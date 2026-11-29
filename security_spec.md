# ASTRION Firestore Security Specification

## 1. Data Invariants
- Every document in `/pilots/{uid}` is strictly private to the authenticated, email-verified user whose `request.auth.uid == uid`. No cross-user reads or list scraping are permitted.
- No PII (email, phone, address) is stored in `/leaderboard/{uid}` or `/pilots/{uid}`.
- `createdAt` and `uid` on `/pilots/{uid}` are immutable after creation; `createdAt` on create and `updatedAt` on create/update must equal `request.time`.
- All arrays (`unlockedShips`, `unlockedLiveries`, `discoveredLocations`) are strictly size-bounded (`<= 8`, `<= 12`, `<= 32`) and checked for valid string content.
- Numeric progression fields (`xp`, `credits`, `kills`, `deaths`, `matchesPlayed`) are bounded (`>= 0`, `<= 10000000`) and non-negative.
- `/leaderboard/{uid}` contains strictly non-PII display metrics (`callsign`, `xp`, `kills`, `shipId`) and can only be written by the owner `uid` with `email_verified == true`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated Read on `/pilots/{uid}`**: `auth: null`, `get /pilots/userA`.
2. **Cross-User Profile Read**: `auth: userB`, `get /pilots/userA`.
3. **Profile Collection Scrape (`list`)**: `auth: userA`, `list /pilots`.
4. **Identity Spoofing on Create**: `auth: userA`, `create /pilots/userA` with `{ uid: "userB", ... }`.
5. **Unverified Email Write**: `auth: userA (email_verified: false)`, `create /pilots/userA`.
6. **Shadow / Ghost Field Injection**: `auth: userA`, `update /pilots/userA` adding `{ isAdmin: true }`.
7. **Immutable Field Tampering**: `auth: userA`, `update /pilots/userA` changing `createdAt` or `uid`.
8. **Client-Forged Timestamp**: `auth: userA`, `update /pilots/userA` with `updatedAt != request.time`.
9. **Oversized String / Resource Poisoning**: `auth: userA`, `update /pilots/userA` with 500-char `callsign`.
10. **Unbounded Array Injection**: `auth: userA`, `update /pilots/userA` with 50 entries in `unlockedShips`.
11. **Invalid Enum Injection**: `auth: userA`, `update /pilots/userA` with `selectedShipId: "deathstar"`.
12. **Cross-User Leaderboard Overwrite**: `auth: userB`, `update /leaderboard/userA` with `{ xp: 999999 }`.
