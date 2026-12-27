# Security Specification & Payload TDD — Qalam Studio

## 1. Data Invariants
1. **Default Deny**: All unauthenticated or unlisted Firestore paths are denied (`allow read, write: if false`).
2. **PII Isolation**: User profiles (`/users/{userId}`) and private street address / payment details (`/users/{userId}/private/{docId}`) are readable ONLY by the owning verified user (`request.auth.uid == userId`) or verified Admin (`enggsubhan51214@gmail.com`). Blanket `isSignedIn()` reads and non-admin collection `list` scraping are strictly blocked.
3. **Privilege & Plan Escalation Prevention**:
   - Regular users can ONLY initialize `/entitlements/{userId}` on signup with `planId == 'free'`, `accessStatus == 'active'`, `toolOverrides.size() == 0`, `blockedTools.size() == 0`, `aiMonthlyLimit == 5`, `customApiKeyAllowed == false`.
   - ONLY verified Admin (`enggsubhan51214@gmail.com` with `email_verified == true` or `/admins/{uid}`) may update or delete `/entitlements/{userId}` or `/payments/{paymentId}` status.
4. **Payment Integrity & Terminal State Locking**:
   - Users may only create `/payments/{paymentId}` with `userId == request.auth.uid`, `status == 'pending'`, `adminNote == ''`, and an existing `/users/{uid}` parent document.
   - Only Admin may transition payment status (`pending` -> `approved` | `rejected`). Non-admins cannot update or delete payments.
5. **Temporal Integrity & Path Hardening**:
   - Every document ID variable (`userId`, `docId`, `paymentId`, `settingId`, `adminUid`) must pass `isValidId()` (`^[a-zA-Z0-9_\-]+$`, `size <= 128`).
   - `createdAt` and `updatedAt` must equal `request.time`; `createdAt` and owner IDs are immutable.

## 2. Adversarial "Dirty Dozen" Payloads (All Must Fail with PERMISSION_DENIED)
1. **Self-Upgrade to Pro**: Regular user writes `/entitlements/{uid}` with `planId: "pro"`.
2. **Self-Grant Tool Override**: Regular user writes `/entitlements/{uid}` with `toolOverrides: ["3d-concept"]`.
3. **Self-Approve Payment**: Regular user updates `/payments/{pid}` setting `status: "approved"`.
4. **Cross-User Payment Forgery**: User A creates `/payments/{pid}` with `userId: "<User B uid>"`.
5. **Email Spoof Admin**: Unverified token (`email: "enggsubhan51214@gmail.com", email_verified: false`) attempts admin read/write.
6. **PII Cross-Read**: User A calls `get()` on `/users/{User B uid}/private/billing`.
7. **Directory Scraping**: Regular user calls `list()` on `/users` or `/entitlements`.
8. **Shadow Ghost Field**: User creates `/users/{uid}` with extra field `isAdmin: true` or `role: "admin"`.
9. **ID Poisoning**: Attacker writes `/payments/../../../../admin` or a 500-char document ID.
10. **Bank Payout Tampering**: Regular user updates `/settings/payoutPublic` to hijack `ibanOrAccount`.
11. **Backdated Timestamp**: User creates `/payments/{pid}` with `createdAt: 0` instead of `request.time`.
12. **Unverified Write**: Unverified email/password user (`email_verified == false`) attempts to submit `/payments/{pid}`.
