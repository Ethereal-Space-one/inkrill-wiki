// Package ui shares the default mark with Vite, even in backend-only builds.
package ui

import _ "embed"

//go:embed leafwiki-ui/public/favicon.svg
var DefaultFaviconSVG []byte
