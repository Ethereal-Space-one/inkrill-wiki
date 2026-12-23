package importer

import (
	"context"
	"errors"
	"fmt"
	"io"

	coreshared "github.com/perber/wiki/internal/core/shared"
	sharederrors "github.com/perber/wiki/internal/core/shared/errors"
	coreimporter "github.com/perber/wiki/internal/importer"
)

// ─── CreateImportPlanUseCase ─────────────────────────────────────────────────

type CreateImportPlanInput struct {
	File           io.Reader
	TargetBasePath string
	RequireEmpty   bool
}

type CreateImportPlanOutput struct {
	Plan *coreimporter.CurrentPlanState
}

type CreateImportPlanUseCase struct {
	svc *coreimporter.ImporterService
}

func NewCreateImportPlanUseCase(svc *coreimporter.ImporterService) *CreateImportPlanUseCase {
	return &CreateImportPlanUseCase{svc: svc}
}

func (uc *CreateImportPlanUseCase) Execute(_ context.Context, in CreateImportPlanInput) (*CreateImportPlanOutput, error) {
	created, err := uc.svc.PlanZipUpload(in.File, in.TargetBasePath, in.RequireEmpty)
	if err != nil {
		if errors.Is(err, coreimporter.ErrPlanChanged) {
			return nil, planChangedError(err)
		}
		if errors.Is(err, coreimporter.ErrImportExecutionRunning) {
			return nil, sharederrors.NewLocalizedError(ErrCodeImporterExecutionRunning, "Import is already running", "import is already running", err)
		}
		// Deliberately static, user-facing messages: err's wrapped chain
		// (e.g. "extract zip to temp: extract zip: write file: file too
		// large: 200 bytes (max 100)") is internal implementation detail —
		// function names and call-path context, not anything a user should
		// see. logRejectedZipExtraction (routes.go) logs it server-side
		// instead.
		if errors.Is(err, coreshared.ErrFileTooLarge) {
			return nil, sharederrors.NewLocalizedError(
				ErrCodeImporterZipEntryTooLarge, "A file inside the uploaded archive is too large",
				"zip entry exceeds the per-file size limit", err,
			)
		}
		if errors.Is(err, coreshared.ErrCumulativeSizeTooLarge) {
			return nil, sharederrors.NewLocalizedError(
				ErrCodeImporterZipExtractedTooLarge, "The uploaded archive is too large once decompressed",
				"decompressed zip contents exceed the total size limit", err,
			)
		}
		if errors.Is(err, coreshared.ErrTooManyEntries) {
			return nil, sharederrors.NewLocalizedError(
				ErrCodeImporterZipTooManyEntries, "The uploaded archive contains too many files",
				"zip archive contains more entries than allowed", err,
			)
		}
		if errors.Is(err, coreshared.ErrDecompressionRatioTooHigh) {
			return nil, sharederrors.NewLocalizedError(
				ErrCodeImporterZipRatioTooHigh, "The uploaded archive looks like a decompression bomb",
				"zip entry's decompression ratio exceeds the allowed maximum", err,
			)
		}
		var duplicate *coreimporter.DuplicateZipEntryError
		if errors.As(err, &duplicate) {
			return nil, sharederrors.NewLocalizedError(
				ErrCodeImporterDuplicateZipEntry, fmt.Sprintf("Duplicate ZIP path %q. Rename or remove the duplicate and upload again.", duplicate.Name),
				"duplicate ZIP path %s", err, duplicate.Name,
			)
		}
		var baseErr *coreimporter.TargetBasePathError
		if errors.As(err, &baseErr) {
			return nil, sharederrors.NewLocalizedError(
				ErrCodeImporterInvalidTargetBasePath, fmt.Sprintf("Target path segment '%s' cannot be used for a new page", baseErr.Segment),
				"target path segment %s cannot be used for a new page", err, baseErr.Segment,
			)
		}
		return nil, err
	}
	plan, err := uc.svc.GetCurrentPlan()
	if err != nil {
		return nil, err
	}
	if plan.ID != created.ID {
		return nil, planChangedError(coreimporter.ErrPlanChanged)
	}
	return &CreateImportPlanOutput{Plan: plan}, nil
}

// ─── GetImportPlanUseCase ────────────────────────────────────────────────────

type GetImportPlanOutput struct {
	Plan *coreimporter.CurrentPlanState
}

type GetImportPlanUseCase struct {
	svc *coreimporter.ImporterService
}

func NewGetImportPlanUseCase(svc *coreimporter.ImporterService) *GetImportPlanUseCase {
	return &GetImportPlanUseCase{svc: svc}
}

func (uc *GetImportPlanUseCase) Execute(_ context.Context) (*GetImportPlanOutput, error) {
	plan, err := uc.svc.GetCurrentPlan()
	if err != nil {
		if errors.Is(err, coreimporter.ErrNoPlan) {
			return nil, sharederrors.NewLocalizedError("importer_no_plan", "No import plan available", "no import plan available", err)
		}
		return nil, err
	}
	return &GetImportPlanOutput{Plan: plan}, nil
}

// ─── ExecuteImportUseCase ────────────────────────────────────────────────────

type ExecuteImportInput struct {
	Choices *coreimporter.ExecutionChoices
	UserID  string
}

type ExecuteImportOutput struct {
	State   *coreimporter.CurrentPlanState
	Started bool
}

type ExecuteImportUseCase struct {
	svc *coreimporter.ImporterService
}

func NewExecuteImportUseCase(svc *coreimporter.ImporterService) *ExecuteImportUseCase {
	return &ExecuteImportUseCase{svc: svc}
}

func (uc *ExecuteImportUseCase) Execute(_ context.Context, in ExecuteImportInput) (*ExecuteImportOutput, error) {
	state, started, err := uc.svc.StartWithChoices(in.UserID, in.Choices)
	if err != nil {
		if errors.Is(err, coreimporter.ErrTargetConflict) {
			return nil, sharederrors.NewLocalizedError(
				ErrCodeImporterTargetConflict, "Check the plan and choose a unique, available slug or skip the conflicting files.",
				"multiple files map to the same page", err,
			)
		}
		if errors.Is(err, coreimporter.ErrImportExecutionRunning) {
			return nil, sharederrors.NewLocalizedError("importer_execution_running", "Import is already running", "import is already running", err)
		}
		if errors.Is(err, coreimporter.ErrNoPlan) {
			return nil, sharederrors.NewLocalizedError("importer_no_plan", "No import plan available", "no import plan available", err)
		}
		if errors.Is(err, coreimporter.ErrImportStateUnavailable) {
			return nil, sharederrors.NewLocalizedError("importer_state_unavailable", "Import state is unavailable", "import state is unavailable", err)
		}
		return nil, err
	}
	return &ExecuteImportOutput{State: state, Started: started}, nil
}

// ─── ClearImportPlanUseCase ──────────────────────────────────────────────────

type ClearImportPlanUseCase struct {
	svc *coreimporter.ImporterService
}

func NewClearImportPlanUseCase(svc *coreimporter.ImporterService) *ClearImportPlanUseCase {
	return &ClearImportPlanUseCase{svc: svc}
}

func (uc *ClearImportPlanUseCase) Execute(ctx context.Context) (*coreimporter.CurrentPlanState, error) {
	return uc.ExecuteIf(ctx, nil)
}

func (uc *ClearImportPlanUseCase) ExecuteIf(_ context.Context, expected *coreimporter.PlanCondition) (*coreimporter.CurrentPlanState, error) {
	state, err := uc.svc.CancelOrClearCurrentPlan(expected)
	if errors.Is(err, coreimporter.ErrPlanChanged) {
		return nil, planChangedError(err)
	}
	if errors.Is(err, coreimporter.ErrImportStateUnavailable) {
		return nil, sharederrors.NewLocalizedError(ErrCodeImporterStateUnavailable, "Import state is unavailable", "import state is unavailable", err)
	}
	return state, err
}

func planChangedError(err error) error {
	return sharederrors.NewLocalizedError(ErrCodeImporterPlanChanged, "Import plan changed. Review the latest status.", "import plan changed", err)
}
