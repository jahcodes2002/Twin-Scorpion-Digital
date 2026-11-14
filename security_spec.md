# Firestore Security Specification

## 1. Data Invariants
1. **Admin-Only Access**: Only authenticated, email-verified agency administrators (`edegraffenreid10@gmail.com` or active entries in `/admins/{uid}`) may read or mutate agency data.
2. **No Self-Assigned Privileges**: A standard user creating or updating `/users/{userId}` cannot set or escalate `role` to `'admin'` unless already verified as an existing admin.
3. **Referential Integrity**: Every `/projects/{projectId}`, `/invoices/{invoiceId}`, and `/subscriptions/{subscriptionId}` must reference an existing `/clients/{clientId}` document on creation (`exists()`).
4. **Master Gate Subcollections**: Every `/subscriptions/{subscriptionId}/updateRequests/{requestId}` must verify that the parent `/subscriptions/{subscriptionId}` exists and `subscriptionId` matches the path parameter.
5. **Strict Schema & No Ghost Fields**: Every write must validate `hasAll` + `hasOnly` (on create), `affectedKeys().hasOnly(...)` (on update), strict string lengths, numeric ranges, and regex ID guards (`^[a-zA-Z0-9_\\-]+$`).
6. **Temporal Integrity & Immortal Fields**: `createdAt == request.time` on create, `updatedAt == request.time` on update, and `createdAt` + `ownerId` remain immutable after creation.
7. **PII Isolation**: User records with `email` and client records with `email`, `phone`, `address` are never readable via blanket `isSignedIn()` rules.
8. **No Card Storage**: Invoice schema explicitly forbids card numbers, CVV, or payment instrument fields via `hasOnly()`.

## 2. Dirty Dozen Adversarial Payloads
1. **Unverified Email Spoof**: Token has `email: "edegraffenreid10@gmail.com"` with `email_verified: false` -> `PERMISSION_DENIED`.
2. **Self-Admin Escalation**: Non-admin user attempts `create` on `/admins/{uid}` with `{ role: "admin", active: true }` -> `PERMISSION_DENIED`.
3. **Shadow Ghost Field Injection**: Admin attempts `create` on `/clients/{id}` with extra field `isVerified: true` -> `PERMISSION_DENIED`.
4. **Path ID Poisoning**: Request targets `/clients/invalid$id*with!junk` -> `PERMISSION_DENIED`.
5. **Oversized String DoW**: Request sends `notes` with 2,500 chars (> 2,000 limit) on `/clients/{id}` -> `PERMISSION_DENIED`.
6. **Orphaned Project Creation**: Project references non-existent `clientId: "ghost_client_999"` -> `PERMISSION_DENIED`.
7. **Client Timestamp Forgery**: Create request supplies client `Date.now()` instead of `request.time` -> `PERMISSION_DENIED`.
8. **Immortal Owner Tampering**: Update request attempts to change `ownerId` on `/projects/{id}` -> `PERMISSION_DENIED`.
9. **Value Type Poisoning**: Update request sets `budget: "five thousand"` (string instead of number) or `progress: 150` (> 100) -> `PERMISSION_DENIED`.
10. **Card Details Leakage Attempt**: Create on `/invoices/{id}` includes `cardNumber: "4111..."` -> `PERMISSION_DENIED`.
11. **Non-Admin PII Read**: Non-admin authenticated user attempts `get` on `/users/{otherUid}` or `/clients/{id}` -> `PERMISSION_DENIED`.
12. **Blanket List Query Bypass**: Non-admin user attempts `list` on `/clients` -> `PERMISSION_DENIED`.
