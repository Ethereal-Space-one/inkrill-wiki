package links

import (
	"cmp"
	"encoding/json"
	"slices"
)

// SubtreeBacklinks returns one representative link per external source.
// Hold ContentLock across the preview so paths and the link index agree.
func (b *LinkService) SubtreeBacklinks(id string) ([]BacklinkResultItem, error) {
	nodes, err := b.treeService.SubtreeRoutes(id)
	if err != nil {
		return nil, err
	}
	scope := make(map[string]string, len(nodes))
	for _, node := range nodes {
		scope[node.ID] = sentinelKey(node.Title)
	}
	matches, err := b.store.externalSources(scope)
	if err != nil {
		return nil, err
	}
	result := make([]BacklinkResultItem, 0, len(matches))
	for _, m := range matches {
		source, err := b.treeService.FindPageByID(m.FromPageID)
		if err != nil {
			continue
		}
		result = append(result, BacklinkResultItem{FromPageID: source.ID, FromTitle: source.Title, FromPath: source.CalculatePath(), ToPageID: m.ToPageID})
	}
	slices.SortFunc(result, func(a, b BacklinkResultItem) int {
		return cmp.Or(cmp.Compare(a.FromTitle, b.FromTitle), cmp.Compare(a.FromPath, b.FromPath))
	})
	return result, nil
}

// Pass the ID-to-title-key map as a single parameter even for large subtrees.
// Match both resolved links and ambiguous [[title]] links. Drive each lookup
// from targets to its index, avoiding a walk of the JSON list for every link.
func (s *LinksStore) externalSources(scope map[string]string) ([]Backlink, error) {
	data, err := json.Marshal(scope)
	if err != nil {
		return nil, err
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	rows, err := s.db.Query(`
        WITH targets(id, title) AS (SELECT key, value FROM json_each(?)),
        incoming(source, target) AS (
            SELECT from_page_id, id FROM targets CROSS JOIN links INDEXED BY idx_links_to_page_id ON to_page_id = id WHERE state = 0
            UNION ALL
            SELECT from_page_id, id FROM targets CROSS JOIN links INDEXED BY idx_links_to_path_lower ON LOWER(to_path) = title WHERE state = 2
        )
        SELECT source, MIN(target) FROM incoming
        WHERE source NOT IN (SELECT id FROM targets)
        GROUP BY source`, string(data))
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var result []Backlink
	for rows.Next() {
		var link Backlink
		if err := rows.Scan(&link.FromPageID, &link.ToPageID); err != nil {
			return nil, err
		}
		result = append(result, link)
	}
	return result, rows.Err()
}
