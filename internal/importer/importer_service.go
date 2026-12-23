package importer

import (
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/perber/wiki/internal/core/shared"
)

type ImporterService struct {
	planner                 *Planner
	planStore               *PlanStore
	extractor               *ZipExtractor
	logger                  *slog.Logger
	assetMaxUploadSizeBytes int64
	workspaceBaseDir        string
	zipExtractionLimits     shared.ExtractionLimits
}

type CurrentPlanState struct {
	ID              string           `json:"id"`
	TreeHash        string           `json:"tree_hash"`
	Items           []PlanItem       `json:"items"`
	Errors          []string         `json:"errors"`
	PlanIssues      []PlanIssue      `json:"plan_issues,omitempty"`
	ExecutionStatus ExecutionStatus  `json:"execution_status"`
	CancelRequested bool             `json:"cancel_requested"`
	ExecutionResult *ExecutionResult `json:"execution_result,omitempty"`
	ExecutionError  *string          `json:"execution_error,omitempty"`
	ExecutionProgress
}

// SetAssetMaxUploadSizeBytes applies the upload setting to imported assets.
// An unlimited asset can use the remaining archive budget. The ZIP still has
// cumulative, expansion-ratio and entry-count limits.
func (is *ImporterService) SetAssetMaxUploadSizeBytes(n int64) {
	is.assetMaxUploadSizeBytes = n
	if n <= 0 {
		is.zipExtractionLimits.MaxEntryBytes = is.zipExtractionLimits.MaxTotalBytes
	} else {
		is.zipExtractionLimits.MaxEntryBytes = max(shared.DefaultZipExtractionLimits.MaxEntryBytes, n)
	}
}

// SetZipExtractionLimits overrides the per-file/cumulative/decompression-ratio
// caps enforced while extracting an uploaded zip (see shared.ExtractionLimits).
// Production always uses shared.DefaultZipExtractionLimits; this exists so
// tests can exercise the same real-filesystem extraction path with small,
// fast-to-construct fixtures instead of multi-hundred-MiB ones.
func (is *ImporterService) SetZipExtractionLimits(limits shared.ExtractionLimits) {
	is.zipExtractionLimits = limits
}

func NewImporterService(planner *Planner, planStore *PlanStore, workspaceBaseDir string, assetMaxUploadSizeBytes int64) *ImporterService {
	if workspaceBaseDir == "" {
		workspaceBaseDir = filepath.Join(os.TempDir(), "wiki-imports")
	}
	service := &ImporterService{
		planner:             planner,
		planStore:           planStore,
		extractor:           NewZipExtractor(),
		logger:              slog.Default().With("component", "ImporterService"),
		workspaceBaseDir:    workspaceBaseDir,
		zipExtractionLimits: shared.DefaultZipExtractionLimits,
	}
	service.SetAssetMaxUploadSizeBytes(assetMaxUploadSizeBytes)
	service.resumeInterruptedExecution()
	return service
}

// CreateImportPlanFromFolder creates an import plan from a folder path
func (is *ImporterService) CreateImportPlanFromFolder(folderPath string, targetBasePath string) (*PlanResult, error) {
	return is.createImportPlanFromFolder(folderPath, targetBasePath, false)
}

func (is *ImporterService) createImportPlanFromFolder(folderPath, targetBasePath string, requireEmpty bool) (*PlanResult, error) {
	entries, err := FindMarkdownEntries(folderPath)
	if err != nil {
		return nil, err
	}

	opts := PlanOptions{
		SourceBasePath: folderPath,
		TargetBasePath: targetBasePath,
	}

	plan, err := is.planner.CreatePlan(entries, opts)
	if err != nil {
		return nil, err
	}

	old, err := is.planStore.publish(&StoredPlan{
		Plan:            plan,
		PlanOptions:     opts,
		WorkspaceRoot:   folderPath,
		CreatedAt:       time.Now(),
		ExecutionStatus: ExecutionStatusPlanned,
	}, requireEmpty)
	if err != nil {
		return nil, err
	}
	if old != nil && old.WorkspaceRoot != folderPath {
		is.cleanupWorkspace(old.WorkspaceRoot)
	}
	is.logger.Info("Import plan created", "entries", len(entries), "workspace", folderPath)
	return plan, nil
}

// GetCurrentPlan retrieves the currently stored import plan
func (is *ImporterService) GetCurrentPlan() (*CurrentPlanState, error) {
	sp, err := is.planStore.Get()
	if err != nil {
		return nil, err
	}
	return currentPlanStateFromStored(sp), nil
}

// ClearCurrentPlan clears the currently stored import plan
func (is *ImporterService) ClearCurrentPlan() error {
	if sp, err := is.planStore.Get(); err == nil && sp != nil {
		if sp.ExecutionStatus == ExecutionStatusRunning {
			return ErrImportExecutionRunning
		}
		if err := os.RemoveAll(sp.WorkspaceRoot); err != nil {
			is.logger.Error("remove workspace failed", "error", err)
		}
	}
	_, err := is.planStore.Clear()
	return err
}

// CancelOrClearCurrentPlan preserves the original unconditioned DELETE for
// older clients. Only remove the workspace detached by this operation.
func (is *ImporterService) CancelOrClearCurrentPlan(expected *PlanCondition) (*CurrentPlanState, error) {
	sp, err := is.planStore.cancelOrClear(expected)
	if err != nil || sp == nil {
		return nil, err
	}
	if sp.ExecutionStatus == ExecutionStatusRunning {
		return currentPlanStateFromStored(sp), nil
	}
	is.cleanupWorkspace(sp.WorkspaceRoot)
	return nil, nil
}

func (is *ImporterService) CancelCurrentPlan() (*CurrentPlanState, bool, error) {
	sp, requested, err := is.planStore.RequestCancel()
	if err != nil {
		return nil, false, err
	}
	return currentPlanStateFromStored(sp), requested, nil
}

// ExecuteCurrentPlan executes the currently stored import plan
func (is *ImporterService) ExecuteCurrentPlan(userID string) (*ExecutionResult, error) {
	sp, started, err := is.planStore.TryStartExecution(userID)
	if err != nil {
		return nil, err
	}
	if !started {
		switch sp.ExecutionStatus {
		case ExecutionStatusRunning:
			return nil, ErrImportExecutionRunning
		case ExecutionStatusCompleted:
			if sp.ExecutionResult == nil {
				return nil, errors.New("import completed without result")
			}
			return sp.ExecutionResult, nil
		case ExecutionStatusCanceled:
			return nil, ErrImportCanceled
		case ExecutionStatusFailed:
			if sp.ExecutionError != nil {
				return nil, errors.New(*sp.ExecutionError)
			}
			return nil, errors.New("import execution failed")
		}
	}

	res, err := is.executeStoredPlan(sp)
	if finishErr := is.planStore.FinishExecution(sp.Plan.ID, res, err); finishErr != nil {
		return nil, finishErr
	}
	is.cleanupWorkspace(sp.WorkspaceRoot)
	if err != nil {
		return nil, err
	}
	return res, nil
}

func (is *ImporterService) StartCurrentPlanExecution(userID string) (*CurrentPlanState, bool, error) {
	return is.StartWithChoices(userID, nil)
}

func (is *ImporterService) StartWithChoices(userID string, choices *ExecutionChoices) (*CurrentPlanState, bool, error) {
	sp, started, err := is.planStore.tryStartExecution(userID, is.planner, choices)
	if err != nil {
		return nil, false, err
	}

	if started {
		go func(snapshot *StoredPlan) {
			res, execErr := is.executeStoredPlan(snapshot)
			if finishErr := is.planStore.FinishExecution(snapshot.Plan.ID, res, execErr); finishErr != nil {
				is.logger.Error("failed to persist finished import state", "error", finishErr)
				return
			}
			is.cleanupWorkspace(snapshot.WorkspaceRoot)
		}(sp)
	}

	return currentPlanStateFromStored(sp), started, nil
}

// FindMarkdownEntries finds markdown files in the given source base path
func FindMarkdownEntries(sourceBasePath string) ([]ImportMDFile, error) {
	out := []ImportMDFile{}

	err := filepath.WalkDir(sourceBasePath, func(p string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}

		if strings.ToLower(filepath.Ext(d.Name())) != ".md" {
			return nil
		}

		rel, err := filepath.Rel(sourceBasePath, p)
		if err != nil {
			return fmt.Errorf("rel: %w", err)
		}

		out = append(out, ImportMDFile{
			SourcePath: filepath.ToSlash(rel),
		})
		return nil
	})

	if err != nil {
		return nil, err
	}

	// Import each parent before any descendant can implicitly create it.
	// A nested index.md names its folder, not another level beneath it.
	depth := func(source string) int {
		d := strings.Count(source, "/")
		if strings.EqualFold(filepath.Base(source), indexFilename) {
			d--
		}
		return d
	}
	sort.SliceStable(out, func(i, j int) bool {
		return depth(out[i].SourcePath) < depth(out[j].SourcePath)
	})
	return out, nil
}

// CreateImportPlanFromZipUpload creates an import plan from an uploaded zip file
func (is *ImporterService) CreateImportPlanFromZipUpload(
	r io.Reader,
	targetBasePath string,
) (*PlanResult, error) {
	return is.PlanZipUpload(r, targetBasePath, false)
}

// PlanZipUpload lets clients that selected a ZIP on an empty screen require
// that no newer import is already under review when their plan is ready.
func (is *ImporterService) PlanZipUpload(r io.Reader, targetBasePath string, requireEmpty bool) (*PlanResult, error) {
	ws, err := is.extractZipReaderToTemp(r)
	if err != nil {
		return nil, fmt.Errorf("extract zip to temp: %w", err)
	}

	plan, err := is.createImportPlanFromFolder(ws.Root, targetBasePath, requireEmpty)
	if err != nil {
		if err := ws.Cleanup(); err != nil {
			is.logger.Error("cleanup failed", "error", err)
		}
		return nil, fmt.Errorf("create import plan from folder: %w", err)
	}
	return plan, nil
}

func (is *ImporterService) extractZipReaderToTemp(r io.Reader) (*ZipWorkspace, error) {
	if err := os.MkdirAll(is.workspaceBaseDir, 0o755); err != nil {
		return nil, fmt.Errorf("create import temp dir: %w", err)
	}

	tmp, err := os.CreateTemp(is.workspaceBaseDir, "upload-*.zip")
	if err != nil {
		return nil, fmt.Errorf("create temp zip: %w", err)
	}
	tmpPath := tmp.Name()
	defer func() {
		if err := os.Remove(tmpPath); err != nil {
			is.logger.Error("remove temp zip failed", "error", err)
		}
	}()

	if _, err := io.Copy(tmp, r); err != nil {
		_ = tmp.Close()
		return nil, fmt.Errorf("store uploaded zip: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return nil, fmt.Errorf("close temp zip: %w", err)
	}

	// With unlimited asset uploads, retain the previous bound for Markdown
	// documents because the planner reads their contents into memory.
	var maxMarkdownBytes int64
	if is.assetMaxUploadSizeBytes <= 0 {
		maxMarkdownBytes = shared.DefaultZipExtractionLimits.MaxEntryBytes
	}
	ws, err := is.extractor.extractToDirWithLimits(tmpPath, is.workspaceBaseDir, is.zipExtractionLimits, maxMarkdownBytes)
	if err != nil {
		return nil, fmt.Errorf("extract zip: %w", err)
	}
	return ws, nil
}

func (is *ImporterService) executeStoredPlan(sp *StoredPlan) (*ExecutionResult, error) {
	exec := NewExecutor(sp.Plan, &sp.PlanOptions, is.assetMaxUploadSizeBytes, is.planner.wiki, is.planner.slugger, is.planner.log).
		WithProgressCallback(func(progress ExecutionProgress, result *ExecutionResult) {
			if err := is.planStore.UpdateExecutionProgress(sp.Plan.ID, progress, result); err != nil {
				is.logger.Error("failed to persist import progress", "error", err)
			}
		}).
		WithCancelCheck(func() bool {
			return is.planStore.IsCancelRequested(sp.Plan.ID)
		}).
		WithResumeState(sp.ProcessedItems, sp.ExecutionResult)
	return exec.Execute(sp.ExecutionUserID)
}

func (is *ImporterService) cleanupWorkspace(workspaceRoot string) {
	if workspaceRoot == "" {
		return
	}
	if err := os.RemoveAll(workspaceRoot); err != nil {
		is.logger.Error("remove workspace failed", "error", err)
	}
}

func currentPlanStateFromStored(sp *StoredPlan) *CurrentPlanState {
	if sp == nil || sp.Plan == nil {
		return nil
	}

	// Plans from older versions held raw filesystem errors. Preserve the
	// number of omissions without sending absolute paths to clients.
	messages := sp.Plan.Errors
	if len(messages) > 0 && len(sp.Plan.PlanIssues) == 0 {
		messages = make([]string, len(messages))
		for i := range messages {
			messages[i] = "source unavailable"
		}
	}
	return &CurrentPlanState{
		ID:              sp.Plan.ID,
		TreeHash:        sp.Plan.TreeHash,
		Items:           sp.Plan.Items,
		Errors:          messages,
		PlanIssues:      sp.Plan.PlanIssues,
		ExecutionStatus: sp.ExecutionStatus,
		CancelRequested: sp.CancelRequested,
		ExecutionResult: sp.ExecutionResult,
		ExecutionError:  sp.ExecutionError,
		ExecutionProgress: ExecutionProgress{
			ProcessedItems:        sp.ProcessedItems,
			TotalItems:            sp.TotalItems,
			CurrentItemSourcePath: sp.CurrentItemSourcePath,
			StartedAt:             sp.StartedAt,
			FinishedAt:            sp.FinishedAt,
		},
	}
}

func (is *ImporterService) resumeInterruptedExecution() {
	sp, err := is.planStore.Get()
	if err != nil || sp == nil {
		if err != nil && !errors.Is(err, ErrNoPlan) {
			is.logger.Error("failed to load persisted importer state", "error", err)
		}
		return
	}
	if sp.ExecutionStatus != ExecutionStatusRunning {
		return
	}
	if sp.ExecutionUserID == "" {
		sp.ExecutionUserID = "system"
	}

	go func(snapshot *StoredPlan) {
		res, execErr := is.executeStoredPlan(snapshot)
		if finishErr := is.planStore.FinishExecution(snapshot.Plan.ID, res, execErr); finishErr != nil {
			is.logger.Error("failed to persist resumed import completion", "error", finishErr)
			return
		}
		is.cleanupWorkspace(snapshot.WorkspaceRoot)
	}(sp)
}
