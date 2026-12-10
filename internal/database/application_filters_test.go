package database

import (
	"path/filepath"
	"reflect"
	"testing"
	"time"
	"tyforms/internal/models"
)

func TestSearchApplicationsWithFilters(t *testing.T) {
	store, err := NewSQLiteStore(filepath.Join(t.TempDir(), "filters.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })

	add := func(username, date, status string, reviewed bool) int {
		t.Helper()
		submitted, err := time.Parse(time.RFC3339, date)
		if err != nil {
			t.Fatal(err)
		}
		app := &models.MinecraftApplication{
			MinecraftUsername: username,
			SubmissionDate:    submitted,
			IsReviewed:        reviewed,
			AcceptanceStatus:  status,
		}
		if err := store.CreateApplication(app); err != nil {
			t.Fatal(err)
		}
		return app.ID
	}
	record := func(appID int, adminID *int, username string) {
		t.Helper()
		if err := store.RecordChange(appID, adminID, username, models.ChangeActionUpdate, nil); err != nil {
			t.Fatal(err)
		}
	}

	alex, sam, former := 1, 2, 3
	old := add("PlayerOld", "2026-04-04T23:59:59Z", "accepted", true)
	start := add("PlayerStart", "2026-04-05T00:00:00Z", "accepted", true)
	end := add("PlayerEnd", "2026-04-06T23:59:59Z", "accepted", true)
	later := add("PlayerLater", "2026-04-07T00:00:00Z", "accepted", true)
	other := add("OtherUser", "2026-04-06T10:00:00Z", "accepted", true)
	pending := add("PlayerPending", "2026-04-06T10:00:00Z", "pending", true)
	unreviewed := add("PlayerNew", "2026-04-06T10:00:00Z", "pending", false)
	imported := add("PlayerImported", "2026-04-06T10:00:00Z", "pending", false)
	for _, id := range []int{old, start, end, later, other} {
		record(id, &sam, "sam")
		record(id, &alex, "alex")
	}
	record(pending, &alex, "alex")
	record(pending, &former, "former")
	record(unreviewed, nil, "system")

	check := func(query string, page, size int, filters ApplicationFilters, wantTotal int, wantIDs ...int) {
		t.Helper()
		apps, total, err := store.SearchApplicationsWithFilters(query, []string{"minecraftUsername"}, page, size, filters)
		if err != nil {
			t.Fatal(err)
		}
		var ids []int
		for _, app := range apps {
			ids = append(ids, app.ID)
		}
		if total != wantTotal || !reflect.DeepEqual(ids, wantIDs) {
			t.Errorf("query %q, page %d, filters %+v: got total %d, IDs %v; want total %d, IDs %v", query, page, filters, total, ids, wantTotal, wantIDs)
		}
	}

	combined := ApplicationFilters{
		SubmittedFrom: "2026-04-05", SubmittedTo: "2026-04-06",
		Status: "accepted", LastModifiedBy: "alex",
	}
	check("Player", 1, 1, combined, 2, end)
	check("Player", 2, 1, combined, 2, start)
	check("Player", 3, 1, combined, 2)
	check("", 1, 50, ApplicationFilters{Status: "pending"}, 1, pending)
	check("", 1, 50, ApplicationFilters{Status: "unreviewed"}, 2, imported, unreviewed)
	check("", 1, 50, ApplicationFilters{LastModifiedBy: "sam"}, 0)
	check("", 1, 50, ApplicationFilters{LastModifiedBy: "former"}, 1, pending)
	check("", 1, 50, ApplicationFilters{LastModifiedBy: "system"}, 0)

	modifiers, err := store.ListApplicationModifiers()
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"alex", "former"}; !reflect.DeepEqual(modifiers, want) {
		t.Errorf("modifiers = %v, want %v", modifiers, want)
	}

	// Removing the last row of the previous page must not skip the next match.
	if err := store.DeleteApplication(end); err != nil {
		t.Fatal(err)
	}
	apps, total, err := store.SearchApplicationsBefore("Player", []string{"minecraftUsername"}, 1, combined, end)
	if err != nil {
		t.Fatal(err)
	}
	if total != 1 || len(apps) != 1 || apps[0].ID != start {
		t.Errorf("cursor page after deletion: got total %d, applications %+v; want total 1, ID %d", total, apps, start)
	}
}
