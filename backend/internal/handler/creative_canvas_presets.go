package handler

import (
	"encoding/json"
	"net/http"
	"sort"
	"strconv"
	"strings"

	"github.com/Wei-Shaw/sub2api/internal/service"
	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
)

type creativeMediaPreset struct {
	ID                string                     `json:"id"`
	Kind              string                     `json:"kind"`
	Model             string                     `json:"model"`
	Options           map[string]json.RawMessage `json:"options"`
	NeedsReference    bool                       `json:"needs_reference"`
	Tier              string                     `json:"tier"`
	Units             int                        `json:"units"`
	UnitSalePriceUSD  string                     `json:"unit_sale_price_usd"`
	TotalSaleUSD      string                     `json:"total_sale_usd"`
	Available         bool                       `json:"available"`
	UnavailableReason string                     `json:"unavailable_reason,omitempty"`
}

// ListMediaPresets lists every enabled, administrator-approved media price
// as a ready-to-use model + options preset, so the canvas never asks a user
// to guess model IDs or option JSON. With api_key_id it also reports whether
// that key can pay for each preset. Provider cost is never returned.
func (h *CreativeCanvasHandler) ListMediaPresets(c *gin.Context) {
	userID, ok := creativeAuthUser(c)
	if !ok {
		return
	}
	if h == nil || h.prices == nil {
		creativeFail(c, http.StatusServiceUnavailable, "Media pricing is unavailable")
		return
	}
	rules, err := h.prices.List(c.Request.Context())
	if err != nil {
		creativeFail(c, http.StatusServiceUnavailable, "Media pricing is unavailable")
		return
	}

	var key *service.APIKey
	if raw := strings.TrimSpace(c.Query("api_key_id")); raw != "" {
		id, parseErr := strconv.ParseInt(raw, 10, 64)
		if parseErr != nil || id <= 0 || h.apiKeys == nil {
			creativeFail(c, http.StatusBadRequest, "Invalid API Key")
			return
		}
		found, getErr := h.apiKeys.GetByID(c.Request.Context(), id)
		if getErr != nil || found == nil || found.UserID != userID {
			creativeFail(c, http.StatusNotFound, "API Key not found")
			return
		}
		key = found
	}

	schedulable := map[string]bool{}
	presets := make([]creativeMediaPreset, 0, len(rules))
	for _, rule := range rules {
		kind := ""
		switch rule.Kind {
		case service.CangyuanImageGeneration:
			kind = "image"
		case service.CangyuanVideoGeneration:
			kind = "video"
		}
		if !rule.Enabled || kind == "" {
			continue
		}
		preset := creativeMediaPreset{
			ID: rule.ID, Kind: kind, Model: rule.Model,
			Options: map[string]json.RawMessage{}, Tier: rule.Snapshot.Tier,
			Units: rule.Snapshot.Units, UnitSalePriceUSD: rule.Snapshot.UnitSalePriceUSD,
		}
		// Reference counts/flags are derived from uploaded media, not typed
		// options; everything else is copied exactly as the rule matches it.
		for name, value := range rule.Options {
			if strings.HasSuffix(name, "_count") || strings.HasSuffix(name, "_present") {
				preset.NeedsReference = true
				continue
			}
			preset.Options[name] = value
		}
		if unit, parseErr := decimal.NewFromString(rule.Snapshot.UnitSalePriceUSD); parseErr == nil && rule.Snapshot.Units > 0 {
			preset.TotalSaleUSD = unit.Mul(decimal.NewFromInt(int64(rule.Snapshot.Units))).StringFixed(8)
		}
		if key != nil {
			if problem := creativeMediaKeyProblem(key, rule.Kind); problem != "" {
				preset.UnavailableReason = problem
			} else if h.media == nil {
				preset.UnavailableReason = "no_account"
			} else {
				cacheKey := string(rule.Kind) + "\x00" + rule.Model
				canRun, seen := schedulable[cacheKey]
				if !seen {
					candidates, candErr := h.media.Candidates(c.Request.Context(), *key.GroupID, rule.Kind, rule.Model)
					canRun = candErr == nil && len(candidates) > 0
					schedulable[cacheKey] = canRun
				}
				if !canRun {
					preset.UnavailableReason = "no_account"
				}
			}
			preset.Available = preset.UnavailableReason == ""
		}
		presets = append(presets, preset)
	}
	sort.SliceStable(presets, func(i, j int) bool {
		if presets[i].Available != presets[j].Available {
			return presets[i].Available
		}
		if presets[i].Kind != presets[j].Kind {
			return presets[i].Kind < presets[j].Kind
		}
		return presets[i].Model < presets[j].Model
	})
	keyProblem := ""
	if key != nil {
		keyProblem = creativeMediaKeyProblem(key, service.CangyuanVideoGeneration)
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{"presets": presets, "key_problem": keyProblem}})
}
