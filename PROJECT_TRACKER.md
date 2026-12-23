# Project Tracker - Remaining & Deferred Work

Tracks **only incomplete, planned, and deferred tasks**. Completed implementations live in [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md), resolved defects and audit fixes in [FIXES.md](./FIXES.md), and QA/test verification in [docs/TESTING.md](./docs/TESTING.md) and [COVERAGE.md](./COVERAGE.md).

---

> **New games:** Follow Rule 5 (Documentation First) in [.agents/rules/architecture.md](./.agents/rules/architecture.md) before writing code. The Cluedo, Ticket to Ride, and Splendor skills/docs were backfilled at implementation time and are now aligned with their engines; future games must land the skill stub, tracker phases, and README registration **before** engine/AI/server/UI code.

---

## Incomplete / Deferred Backlog

### Engine & Server (`@packages/server`)
- **Wire Protocol v2 (Merged `STATE_UPDATE` + `EVENTS`):** Combine `STATE_UPDATE` and `EVENTS` into a single atomic frame behind a versioned protocol (deferred because current server/client tests assert the two-frame contract).

### Operations & Scaling
- **Multi-Instance Server Topology:** Current `docker-compose.yml` runs a single `server` instance (Rule 19 single-writer holds). Supporting multiple instances requires room-affinity/sticky-session routing or a Redis CAS/ownership lease before adding a second server replica.

---

## Documentation-First Backfill Record (Rule 5)

- **Cluedo / Ticket to Ride / Splendor:** Implemented before full plan/skill files existed; skill docs (`.agents/skills/*-engine/SKILL.md`), `docs/ARCHITECTURE.md`, and this tracker are now backfilled to match the shipped rulesets. Historical commit ordering cannot be changed; the forward process requirement above is enforced by Rule 5.
