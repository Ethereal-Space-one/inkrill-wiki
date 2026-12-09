// Package usersettings stores each user's private preferences (language,
// autosave, ...). Like favorites, this data is not derived from the
// filesystem tree and must never be touched by resync (see ADR-0001).
package usersettings

import "time"

// DefaultLanguage is the fallback when neither the user nor the site specifies a language.
const DefaultLanguage = "en"

// DefaultDateFormat / DefaultTimeFormat mean "follow the active UI language"
// — the value assigned to a user who has never picked an explicit format.
const (
	DefaultDateFormat = "locale"
	DefaultTimeFormat = "locale"
)

// UserSettings holds a single user's preferences.
type UserSettings struct {
	UserID string `json:"userId"`
	// An empty stored language follows the site default.
	Language   string    `json:"language"`
	AutoSave   bool      `json:"autoSave"`
	DateFormat string    `json:"dateFormat"`
	TimeFormat string    `json:"timeFormat"`
	UpdatedAt  time.Time `json:"updatedAt"`
}

// DefaultUserSettings returns the settings a user has before ever saving any
// preferences — never persisted by itself, only returned in-memory by Get.
func DefaultUserSettings(userID string) *UserSettings {
	return &UserSettings{
		UserID:     userID,
		AutoSave:   true,
		DateFormat: DefaultDateFormat,
		TimeFormat: DefaultTimeFormat,
	}
}

// EffectiveLanguage resolves an unset preference against the site default.
func (s UserSettings) EffectiveLanguage(siteDefault string) string {
	if IsAllowedLanguage(s.Language) {
		return s.Language
	}
	if IsAllowedLanguage(siteDefault) {
		return siteDefault
	}
	return DefaultLanguage
}
