# Category and Service Management

Public endpoints:
- `GET /api/v1/categories`
- `GET /api/v1/categories/:idOrSlug`
- `GET /api/v1/services`
- `GET /api/v1/services/:idOrSlug`

Administrator endpoints require `categories.manage` or `services.manage`:
- `POST/PATCH /api/v1/admin/categories`
- `GET /api/v1/admin/categories/:id/services` (requires `categories.manage`)
- `PATCH /api/v1/admin/categories/:id/status`
- `POST/PATCH /api/v1/admin/services`
- `DELETE /api/v1/admin/services/:id` (requires `services.manage`)
- `PATCH /api/v1/admin/services/:id/status`

Categories support parent/child relationships and ordering. Services remain dependent on an active category and prefer deactivation over deletion.

The admin category-services endpoint is paginated (`page`, `limit`) and returns
services directly assigned to the selected category or any non-deleted
subcategory. Inactive services remain visible; deleted services are excluded.
Each `listingCount` counts all provider assignments, including inactive or
unapproved providers. It does not count service requests or bookings.

An administrator with `services.manage` can add a service directly to a
category or soft-delete a service only when it has no provider assignments.
Deletion preserves historical service requests and reserves the service URL.
Category service counts include deleted services, so they can still prevent
category deletion. Concurrent provider assignments and deletion are serialized.
