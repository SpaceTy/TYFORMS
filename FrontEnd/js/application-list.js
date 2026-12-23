import { getUsername } from "./api.js";

// Review actions only change status and the last admin to modify the application.
export function updateApplicationItem(list, applications, createItem, filters, id, updated, restore = false) {
  const index = applications.findIndex((application) => application.id === id);
  const fits = updated &&
    (!filters.status || filters.status === (updated.isReviewed ? updated.acceptanceStatus : "unreviewed")) &&
    (!filters.lastModifiedBy || filters.lastModifiedBy === getUsername());

  if (index >= 0) {
    const item = list.querySelector(`[data-application-id="${id}"]`);
    const details = list.querySelector(`[data-detail-for="${id}"]`);
    if (fits) {
      applications[index] = updated;
      item?.replaceWith(createItem(updated));
      details?.remove();
      return 0;
    }
    applications.splice(index, 1);
    item?.remove();
    details?.remove();
    return -1;
  }

  if (!fits || !restore) return 0;
  const nextIndex = applications.findIndex((application) => application.id < id);
  const next = nextIndex === -1
    ? list.querySelector(".list-end, .list-loading")
    : list.querySelector(`[data-application-id="${applications[nextIndex].id}"]`);
  applications.splice(nextIndex === -1 ? applications.length : nextIndex, 0, updated);
  list.insertBefore(createItem(updated), next);
  return 1;
}
