# CanalFlow vMix Firestore Security Specification

## 1. Data Invariants
1. Every document under `/users/{userId}` and its subcollections (`mediaItems`, `series`, `playlists`, `adPods`, `dayTemplates`, `scheduleDays`, `vmixConfig`, `remoteStatus`, `remoteCommands`) is strictly owned by `request.auth.uid == userId`.
2. Unauthenticated users and users without verified email (`request.auth.token.email_verified == true`) have zero read/write access.
3. All document IDs (`userId`, `itemId`, `seriesId`, `playlistId`, `podId`, `templateId`, `dayId`, `configId`, `statusId`, `commandId`) must pass `isValidId()` (`<= 128` chars, `^[a-zA-Z0-9_\-]+$`).
4. `ownerId` (or `uid` on `/users/{userId}`) is immutable on update and must equal `request.auth.uid`.
5. `createdAt` must equal `request.time` on create and remain immutable on update; `updatedAt` must equal `request.time` on both create and update.
6. All strings have explicit `.size()` upper bounds, all integers have range bounds, and all arrays are strictly bounded (`<= 400` episodes, `<= 200` mediaIds, `<= 250` blocks, `<= 40` slots, `<= 50` spots, `<= 7` daysOfWeek).
7. Every `allow list` validates `resource.data.ownerId == request.auth.uid` directly without client delegation.
8. No PII (email, phone, address) is stored in `UserStationProfile`.
9. `remoteCommands` must be created with `status == 'pending'`, immutable `action`/`targetId`/`label`/`createdAtClientMs`, and terminal state locking once `status` transitions to `'executed'`, `'failed'`, or `'expired'`.

## 2. Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Cross-Tenant Read/List**: User B (`uid: "userB"`) attempts `get` or `list` on `/users/userA/mediaItems` or `/users/userA/remoteCommands`.
2. **Owner Spoofing on Create**: User A attempts `create` on `/users/userA/remoteCommands/cmd1` with `ownerId: "userB"`.
3. **Unverified Email Write**: User A with `email_verified: false` attempts `create` on `/users/userA/remoteCommands/cmd1`.
4. **Shadow Ghost Field Injection**: User A attempts `create` or `update` on `remoteStatus` adding an undeclared field `isAdmin: true`.
5. **ID Poisoning**: User A attempts `create` with path ID containing 200+ characters or `/` or `$` characters.
6. **Temporal Spoofing on Create**: User A attempts `create` with client-forged `createdAt` not equal to `request.time`.
7. **Immutable Field Mutation**: User A attempts `update` changing `action` or `createdAt` on an existing `remoteCommands` document.
8. **Type Poisoning on Update**: User A attempts `update` on `vmixConfig` setting `port: "8088"` (string instead of int) or `port: 999999`.
9. **Terminal State Re-opening**: User A attempts `update` on a `remoteCommands` doc whose existing `status` is `'executed'` back to `'pending'`.
10. **Invalid Enum Value**: User A attempts `create` on `remoteCommands` with `action: "DELETE_DATABASE"`.
11. **Oversized String Exhaustion**: User A attempts `create` on `remoteStatus` with `currentTitle` of length 5000 (exceeds `<= 120`).
12. **Blanket Unscoped Query**: User A attempts `collectionGroup('remoteCommands')` or querying without matching `userId == request.auth.uid`.
