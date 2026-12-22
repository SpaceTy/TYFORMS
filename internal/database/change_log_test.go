package database

import (
	"path/filepath"
	"reflect"
	"strconv"
	"testing"
	"tyforms/internal/models"
)

func TestSearchChangesFiltersBeforePaging(t *testing.T) {
	store, err := NewSQLiteStore(filepath.Join(t.TempDir(), "history.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })

	app := &models.MinecraftApplication{MinecraftUsername: "ExamplePlayer"}
	if err := store.CreateApplication(app); err != nil {
		t.Fatal(err)
	}
	adminID := 7
	note := "First line\n100%_done"
	fields := []models.FieldChange{{Field: "reviewNotes", New: &note}}
	record := func(actor *int, username, action, date string) int {
		t.Helper()
		if err := store.RecordChange(app.ID, actor, username, action, fields); err != nil {
			t.Fatal(err)
		}
		entries, err := store.GetApplicationChanges(app.ID)
		if err != nil {
			t.Fatal(err)
		}
		id := entries[len(entries)-1].ID
		if _, err := store.db.Exec(`UPDATE change_log SET created_at = ? WHERE id = ?`, date, id); err != nil {
			t.Fatal(err)
		}
		return id
	}

	record(&adminID, "system", models.ChangeActionReview, "2026-04-04T23:59:59Z")
	from := record(&adminID, "system", models.ChangeActionReview, "2026-04-05T00:00:00Z")
	submission := record(nil, "system", models.ChangeActionCreate, "2026-04-05T12:00:00Z")
	through := record(&adminID, "system", models.ChangeActionReview, "2026-04-06T23:59:59Z")
	record(&adminID, "system", models.ChangeActionUpdate, "2026-04-06T23:59:59Z")
	record(&adminID, "system", models.ChangeActionReview, "2026-04-07T00:00:00Z")

	filters := HistoryFilters{
		Action: models.ChangeActionReview, AdminUsername: "system",
		From: "2026-04-05", Through: "2026-04-06",
	}
	check := func(query string, limit, beforeID, wantCursor int, wantIDs ...int) {
		t.Helper()
		entries, cursor, err := store.SearchChanges(query, filters, limit, beforeID)
		if err != nil {
			t.Fatal(err)
		}
		var ids []int
		for _, entry := range entries {
			ids = append(ids, entry.ID)
		}
		if cursor != wantCursor || !reflect.DeepEqual(ids, wantIDs) {
			t.Errorf("query %q, before %d: got IDs %v and cursor %d; want IDs %v and cursor %d",
				query, beforeID, ids, cursor, wantIDs, wantCursor)
		}
	}

	check("EXAMPLEplayer", 1, 0, through, through)
	check("EXAMPLEplayer", 1, through, 0, from)
	check("line\n100%_done", 10, 0, 0, through, from)
	check("100%Xdone", 10, 0, 0)

	filters = HistoryFilters{SystemOnly: true}
	check("#"+strconv.Itoa(app.ID), 10, 0, 0, submission)

	admins, err := store.ListHistoryAdmins()
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(admins, []string{"system"}) {
		t.Errorf("got history admins %v; want [system]", admins)
	}
}
