package service

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// clearProbeRepo is an in-memory AuditLogRepository for ClearAll.
type clearProbeRepo struct {
	createdAt []time.Time
	inserted  []*AuditLog
	truncated bool
}

func (r *clearProbeRepo) BatchInsert(context.Context, []*AuditLog) (int64, error) { return 0, nil }
func (r *clearProbeRepo) Insert(_ context.Context, log *AuditLog) error {
	r.inserted = append(r.inserted, log)
	return nil
}
func (r *clearProbeRepo) List(context.Context, *AuditLogFilter) (*AuditLogList, error) {
	return &AuditLogList{}, nil
}
func (r *clearProbeRepo) GetByID(context.Context, int64) (*AuditLog, error) { return nil, nil }
func (r *clearProbeRepo) Count(context.Context) (int64, error) {
	return int64(len(r.createdAt)), nil
}
func (r *clearProbeRepo) TruncateAll(context.Context) error {
	r.truncated = true
	r.createdAt = nil
	return nil
}
func (r *clearProbeRepo) DeleteBefore(_ context.Context, cutoff time.Time, batchSize int) (int64, error) {
	kept := r.createdAt[:0]
	var deleted int64
	for _, at := range r.createdAt {
		if at.Before(cutoff) && deleted < int64(batchSize) {
			deleted++
			continue
		}
		kept = append(kept, at)
	}
	r.createdAt = kept
	return deleted, nil
}

func TestAuditLogClearKeepsRecentWindow(t *testing.T) {
	now := time.Now().UTC()
	repo := &clearProbeRepo{}
	// More old rows than one batch, so ClearAll has to loop.
	for i := 0; i < auditRetentionBatchSize+3; i++ {
		repo.createdAt = append(repo.createdAt, now.AddDate(0, 0, -(AuditClearProtectedDays+1)))
	}
	recent := []time.Time{now.Add(-time.Hour), now.AddDate(0, 0, -(AuditClearProtectedDays - 1))}
	repo.createdAt = append(repo.createdAt, recent...)

	svc := &AuditLogService{repo: repo}
	deleted, err := svc.ClearAll(context.Background(), &AuditLog{})
	require.NoError(t, err)

	require.False(t, repo.truncated, "clearing must never truncate the whole table")
	require.Equal(t, int64(auditRetentionBatchSize+3), deleted)
	require.Equal(t, recent, repo.createdAt, "entries inside the protected window must survive")

	require.Len(t, repo.inserted, 1)
	trace := repo.inserted[0]
	require.Equal(t, AuditActionAuditLogClear, trace.Action)
	require.Equal(t, int64(auditRetentionBatchSize+3), trace.Extra["deleted_rows"])
	require.Equal(t, AuditClearProtectedDays, trace.Extra["kept_recent_days"])
}
