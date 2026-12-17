package service

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestParseCangyuanMediaFailureShapes(t *testing.T) {
	cases := []struct {
		name, body, code, message string
	}{
		{"nested", `{"status":"failed","error":{"code":"content_policy","message":"Prompt was blocked"}}`, "content_policy", "Prompt was blocked"},
		{"numeric code", `{"error":{"code":4031,"message":"quota"}}`, "4031", "quota"},
		{"type fallback", `{"error":{"type":"upstream_error","message":"busy"}}`, "upstream_error", "busy"},
		{"string error", `{"error":"model offline"}`, "", "model offline"},
		{"fail_reason", `{"status":"failed","fail_reason":"duration not supported"}`, "", "duration not supported"},
		{"failure_reason", `{"failure_reason":"no credit"}`, "", "no credit"},
		{"message fallback", `{"message":"invalid size","code":"bad_size"}`, "bad_size", "invalid size"},
		{"nothing", `{"status":"failed"}`, "", ""},
		{"malformed", `not json`, "", ""},
	}
	for _, tc := range cases {
		got := parseCangyuanMediaFailure([]byte(tc.body))
		if got.Code != tc.code || got.Message != tc.message {
			t.Errorf("%s: got %+v", tc.name, got)
		}
	}
}

func TestSanitizeCangyuanMediaFailureRedactsSecretsAndBoundsLength(t *testing.T) {
	got := sanitizeCangyuanMediaFailure("bad code with spaces",
		"failed at https://internal.example/x?token=1 key sk-abcdefghijklmnop from 10.0.0.12:8080\nBearer abc.def\tend")
	if got.Code != "" {
		t.Errorf("invalid code must be dropped, got %q", got.Code)
	}
	for _, leak := range []string{"internal.example", "sk-abcdefghijklmnop", "10.0.0.12", "abc.def", "\n", "\t"} {
		if strings.Contains(got.Message, leak) {
			t.Errorf("message leaks %q: %q", leak, got.Message)
		}
	}
	long := sanitizeCangyuanMediaFailure("", strings.Repeat("错", 500))
	if n := len([]rune(long.Message)); n != cangyuanFailureMessageLimit {
		t.Errorf("message must be capped, got %d runes", n)
	}
}

func TestCangyuanMediaPollKeepsFailureReasonOnlyForFailedTasks(t *testing.T) {
	body := `{"id":"task_1","status":"failed","error":{"code":"video_disabled","message":"Account has no video quota"}}`
	client := &CangyuanMediaClient{APIKey: "k", HTTP: cangyuanMediaTestHTTPClient(func(*http.Request) (*http.Response, error) {
		return cangyuanMediaTestResponse(200, body), nil
	})}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	task, err := client.Poll(ctx, CangyuanVideoGeneration, "task_1")
	if err != nil {
		t.Fatal(err)
	}
	if f := task.Failure(); f.Code != "video_disabled" || f.Message != "Account has no video quota" {
		t.Fatalf("unexpected failure %+v", f)
	}
	task.Status = "in_progress"
	if !task.Failure().Empty() {
		t.Fatal("a running task must not report a failure")
	}
}

func TestCangyuanMediaRejectionCarriesProviderReason(t *testing.T) {
	client := &CangyuanMediaClient{APIKey: "k", HTTP: cangyuanMediaTestHTTPClient(func(*http.Request) (*http.Response, error) {
		return cangyuanMediaTestResponse(400, `{"error":{"code":"invalid_duration","message":"duration must be 5 or 10"}}`), nil
	})}
	_, err := client.Submit(context.Background(), CangyuanVideoGeneration, []byte(`{"model":"m","prompt":"p"}`))
	rejected, ok := err.(*CangyuanMediaRejectedError)
	if !ok {
		t.Fatalf("expected rejection, got %v", err)
	}
	if rejected.Failure.Code != "invalid_duration" || rejected.Failure.Message != "duration must be 5 or 10" {
		t.Fatalf("unexpected failure %+v", rejected.Failure)
	}
}

type failureTestStore struct{ job *CangyuanMediaJob }

func (s *failureTestStore) Create(context.Context, *CangyuanMediaJob, time.Duration) error {
	return nil
}
func (s *failureTestStore) Get(context.Context, string) (*CangyuanMediaJob, error) {
	copy := *s.job
	return &copy, nil
}
func (s *failureTestStore) CompareAndSwap(_ context.Context, job *CangyuanMediaJob, _ int64) error {
	copy := *job
	s.job = &copy
	return nil
}

func TestCangyuanMediaObserveRecordsFailureOnce(t *testing.T) {
	store := &failureTestStore{job: &CangyuanMediaJob{
		ID: "cyjob_0123456789abcdef0123456789abcdef", UserID: 1, APIKeyID: 2, Kind: CangyuanVideoGeneration,
		UpstreamTaskID: "task_1", Status: CangyuanMediaJobProcessing, BillingState: "held",
	}}
	svc := &CangyuanMediaJobService{Store: store}
	owner := CangyuanMediaJobOwner{UserID: 1, APIKeyID: 2}
	failed := &CangyuanMediaTask{ID: "task_1", Status: "failed",
		raw: []byte(`{"id":"task_1","status":"failed","fail_reason":"upstream overloaded"}`)}
	job, err := svc.Observe(context.Background(), owner, "cyjob_0123456789abcdef0123456789abcdef", failed)
	if err != nil {
		t.Fatal(err)
	}
	if job.Status != CangyuanMediaJobFailed || job.FailureMessage != "upstream overloaded" {
		t.Fatalf("failure not recorded: %+v", job)
	}
	// A repeated failed observation must neither error nor rewrite the reason.
	again := &CangyuanMediaTask{ID: "task_1", Status: "failed", raw: []byte(`{"fail_reason":"other"}`)}
	job, err = svc.Observe(context.Background(), owner, "cyjob_0123456789abcdef0123456789abcdef", again)
	if err != nil || job.FailureMessage != "upstream overloaded" {
		t.Fatalf("reason must be immutable, got %+v err=%v", job, err)
	}
}
