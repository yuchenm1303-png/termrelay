package service

import (
	"encoding/json"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// CangyuanMediaFailure is a short, sanitized reason for a failed or rejected
// media generation. It is shown to the task owner, so it must never carry
// URLs, credentials or unbounded provider text.
type CangyuanMediaFailure struct {
	Code    string
	Message string
}

func (f CangyuanMediaFailure) Empty() bool { return f.Code == "" && f.Message == "" }

const cangyuanFailureMessageLimit = 200

var (
	cangyuanFailureCodePattern = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,64}$`)
	cangyuanFailureURLPattern  = regexp.MustCompile(`(?i)\b(?:https?|wss?|ftp)://\S+`)
	cangyuanFailureKeyPattern  = regexp.MustCompile(`(?i)\b(?:sk|pk|rk|key|tok)[-_][A-Za-z0-9_-]{8,}|\bbearer\s+\S+`)
	cangyuanFailureIPPattern   = regexp.MustCompile(`\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b`)
)

// parseCangyuanMediaFailure accepts the common provider shapes:
// {"error":{"code","message"}}, {"error":"text"}, {"fail_reason":"text"},
// {"failure_reason":"text"} and, as a last resort, a top-level "message".
func parseCangyuanMediaFailure(body []byte) CangyuanMediaFailure {
	var shape struct {
		Error         json.RawMessage `json:"error"`
		FailReason    string          `json:"fail_reason"`
		FailureReason string          `json:"failure_reason"`
		Code          json.RawMessage `json:"code"`
		Message       string          `json:"message"`
	}
	if json.Unmarshal(body, &shape) != nil {
		return CangyuanMediaFailure{}
	}
	var code, message string
	if len(shape.Error) > 0 && string(shape.Error) != "null" {
		var nested struct {
			Code    json.RawMessage `json:"code"`
			Type    string          `json:"type"`
			Message string          `json:"message"`
		}
		var text string
		if json.Unmarshal(shape.Error, &text) == nil {
			message = text
		} else if json.Unmarshal(shape.Error, &nested) == nil {
			code = cangyuanFailureRawCode(nested.Code)
			if code == "" {
				code = nested.Type
			}
			message = nested.Message
		}
	}
	if message == "" {
		message = firstNonEmpty(shape.FailReason, shape.FailureReason, shape.Message)
	}
	if code == "" {
		code = cangyuanFailureRawCode(shape.Code)
	}
	return sanitizeCangyuanMediaFailure(code, message)
}

func cangyuanFailureRawCode(raw json.RawMessage) string {
	if len(raw) == 0 {
		return ""
	}
	var text string
	if json.Unmarshal(raw, &text) == nil {
		return text
	}
	var number json.Number
	if json.Unmarshal(raw, &number) == nil {
		return number.String()
	}
	return ""
}

func sanitizeCangyuanMediaFailure(code, message string) CangyuanMediaFailure {
	code = strings.TrimSpace(code)
	if !cangyuanFailureCodePattern.MatchString(code) {
		code = ""
	}
	message = cangyuanFailureURLPattern.ReplaceAllString(message, "[link]")
	message = cangyuanFailureKeyPattern.ReplaceAllString(message, "[redacted]")
	message = cangyuanFailureIPPattern.ReplaceAllString(message, "[host]")
	message = strings.Map(func(r rune) rune {
		if r == utf8.RuneError || (unicode.IsControl(r) && r != ' ') {
			return ' '
		}
		return r
	}, message)
	message = strings.Join(strings.Fields(message), " ")
	if utf8.RuneCountInString(message) > cangyuanFailureMessageLimit {
		message = string([]rune(message)[:cangyuanFailureMessageLimit-1]) + "…"
	}
	return CangyuanMediaFailure{Code: code, Message: message}
}

// Failure returns the sanitized reason of a failed upstream task.
func (t *CangyuanMediaTask) Failure() CangyuanMediaFailure {
	if t == nil || t.Status != "failed" || len(t.raw) == 0 {
		return CangyuanMediaFailure{}
	}
	return parseCangyuanMediaFailure(t.raw)
}
