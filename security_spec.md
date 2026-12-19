# CanalFlow vMix Firestore Security Specification

## 1. Data Invariants
1. Every document under `/users/{userId}` and its subcollections (`mediaItems`, `series`, `playlists`, `adPods`, `dayTemplates`, `scheduleDays`, `vmixConfig`) is strictly owned by `request.auth.uid == userId`.
2. Unauthenticated users and users without verified email (`request.auth.token.email_verified == true`) have zero read/write access.
3. All document IDs (`userId`, `itemId`, `seriesId`, `playlistId`, `podId`, `templateId`, `dayId`, `configId`) must pass `isValidId()` (`<= 128` chars, `^[a-zA-Z0-9_\-]+$`).
4. `ownerId` (or `uid` on `/users/{userId}`) is immutable on update and must equal `request.auth.uid`.
5. `createdAt` must equal `request.time` on create and remain immutable on update; `updatedAt` must equal `request.time` on both create and update.
6. All strings have explicit `.size()` upper bounds, all integers have range bounds, and all arrays are strictly bounded (`<= 120` episodes, `<= 100` mediaIds, `<= 80` blocks, `<= 40` slots, `<= 25` spots, `<= 7` daysOfWeek).
7. Every `allow list` validates `resource.data.ownerId == request.auth.uid` directly without client delegation.
8. No PII (email, phone, address) is stored in `UserStationProfile`.

## 2. Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Cross-Tenant Read/List**: User B (`uid: "userB"`) attempts `get` or `list` on `/users/userA/mediaItems`.
2. **Owner Spoofing on Create**: User A attempts `create` on `/users/userA/mediaItems/item1` with `ownerId: "userB"`.
3. **Unverified Email Write**: User A with `email_verified: false` attempts `create` on `/users/userA/mediaItems/item1`.
4. **Shadow Ghost Field Injection**: User A attempts `create` or `update` on `mediaItems` adding an undeclared field `isAdmin: true`.
5. **ID Poisoning**: User A attempts `create` with path ID containing 200+ characters or `/` or `$` characters.
6. **Temporal Spoofing on Create**: User A attempts `create` with client-forged `createdAt` not equal to `request.time`.
7. **Immutable Field Mutation**: User A attempts `update` changing `createdAt` or `ownerId` on an existing `series` document.
8. **Type Poisoning on Update**: User A attempts `update` on `vmixConfig` setting `port: "8088"` (string instead of int) or `port: 999999`.
9. **Unbounded Array Exhaustion**: User A attempts `create` on `adPods` with `spotIds` containing 50 items (exceeds `<= 25` cap) or non-string element `[123]`.
10. **Invalid Enum Value**: User A attempts `create` on `mediaItems` with `category: "livestream_hack"`.
11. **Oversized String Exhaustion**: User A attempts `create` on `mediaItems` with `title` of length 5000 (exceeds `<= 120`).
12. **Blanket Unscoped Query**: User A attempts `collectionGroup('mediaItems')` or querying without matching `userId == request.auth.uid`.
