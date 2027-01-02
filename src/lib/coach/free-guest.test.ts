import { beforeAll, describe, expect, it } from "vitest";
import { getClient, setFreeGuest } from "./clients";
import { loadDashboard } from "./dashboard";
import type { Db } from "./db";
import { loadMemberRows, loadMembersAndGuests } from "./overview";
import { londonToday } from "./time";
import { testDb } from "./test-support";

let db: Db;
let sql: (q: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;

beforeAll(async () => {
  ({ db, sql } = await testDb());
}, 60_000);

describe("free guests", () => {
  it("nobody is one by default; marked, they leave the member list and the active count, and can be put back", async () => {
    const [guest] = await sql("insert into akb_clients (full_name, email, status) values ('Gia Guest', 'gia@example.com', 'active') returning id");
    await sql("insert into akb_clients (full_name, email, status) values ('Moe Member', 'moe@example.com', 'active')");
    const id = String(guest.id);
    const today = londonToday();
    const count = async () => {
      const [rows, dash] = await Promise.all([loadMemberRows(db, today), loadDashboard(db, today)]);
      if (!rows.ok || !dash.ok) throw new Error("load");
      return { names: rows.data.map((m) => m.name), active: dash.data.activeClients, guests: dash.data.freeGuests };
    };

    const before = await getClient(db, id);
    expect(before.ok && before.data?.free_guest).toBe(false);
    expect(await count()).toEqual({ names: ["Gia Guest", "Moe Member"], active: 2, guests: 0 });

    expect((await setFreeGuest(db, id, true)).ok).toBe(true);
    expect(await count()).toEqual({ names: ["Moe Member"], active: 1, guests: 1 });
    const split = await loadMembersAndGuests(db, today);
    expect(split.ok && split.data.guests).toEqual([{ clientId: id, name: "Gia Guest", lastClass: null }]);
    // Still an ordinary active client otherwise.
    expect(await sql("select status from akb_clients where id = $1", [id])).toEqual([{ status: "active" }]);

    await setFreeGuest(db, id, false);
    expect(await count()).toEqual({ names: ["Gia Guest", "Moe Member"], active: 2, guests: 0 });
  });

  // Last: it takes the column away, as on a database the migration hasn't reached.
  it("before the migration is applied, everyone counts as they do today", async () => {
    await sql("alter table akb_clients drop column free_guest");
    const rows = await loadMembersAndGuests(db, londonToday());
    expect(rows.ok && { members: rows.data.members.length, guests: rows.data.guests.length }).toEqual({ members: 2, guests: 0 });
  });
});
