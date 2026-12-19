import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { userNote } from "@/db/schema";
import { NOTE_BODY_MAX, NOTE_TITLE_MAX, NOTES_PER_USER_MAX } from "@/domain/user-notes";
import { UserError } from "@/server/errors";
import { createUserNote, deleteUserNote, listUserNotes, updateUserNote } from "@/server/user-notes";

const t0 = new Date("2026-12-19T10:00:00Z");
const later = (min: number) => new Date(t0.getTime() + min * 60_000);

describe("personal notes", () => {
  it("creates a note with a trimmed name and keeps the text with its line breaks", () => {
    const db = createTestDb();
    const n = createUserNote(db, "u1", { title: "  Testo   benvenuto ", body: "  Riga 1\r\nRiga 2\n\n" }, t0);
    expect(n.title).toBe("Testo benvenuto");
    expect(n.body).toBe("  Riga 1\nRiga 2");
    expect(n.createdAt).toEqual(t0);
    expect(n.updatedAt).toEqual(t0);
  });

  it("allows an empty text but not an empty name or oversized fields", () => {
    const db = createTestDb();
    expect(createUserNote(db, "u1", { title: "Vuota", body: "" }).body).toBe("");
    expect(() => createUserNote(db, "u1", { title: "   ", body: "x" })).toThrow(UserError);
    expect(() => createUserNote(db, "u1", { title: "x".repeat(NOTE_TITLE_MAX + 1), body: "" })).toThrow(UserError);
    expect(() => createUserNote(db, "u1", { title: "ok", body: "x".repeat(NOTE_BODY_MAX + 1) })).toThrow(UserError);
  });

  it("lists only the owner's notes, last changed first", () => {
    const db = createTestDb();
    const a = createUserNote(db, "u1", { title: "A", body: "a" }, t0);
    createUserNote(db, "u1", { title: "B", body: "b" }, later(1));
    createUserNote(db, "u2", { title: "Altrui", body: "no" }, later(2));
    expect(listUserNotes(db, "u1").map((n) => n.title)).toEqual(["B", "A"]);
    updateUserNote(db, "u1", a.id, { title: "A2", body: "a2" }, later(3));
    expect(listUserNotes(db, "u1").map((n) => n.title)).toEqual(["A2", "B"]);
    expect(listUserNotes(db, "u2").map((n) => n.title)).toEqual(["Altrui"]);
  });

  it("never changes or deletes another account's note", () => {
    const db = createTestDb();
    const mine = createUserNote(db, "u1", { title: "Mia", body: "segreta" }, t0);
    expect(() => updateUserNote(db, "u2", mine.id, { title: "Presa", body: "" })).toThrow(UserError);
    expect(() => deleteUserNote(db, "u2", mine.id)).toThrow(UserError);
    expect(listUserNotes(db, "u1")[0]).toMatchObject({ title: "Mia", body: "segreta" });
  });

  it("deletes a note, then answers not found", () => {
    const db = createTestDb();
    const n = createUserNote(db, "u1", { title: "Da buttare", body: "" });
    deleteUserNote(db, "u1", n.id);
    expect(listUserNotes(db, "u1")).toEqual([]);
    expect(() => deleteUserNote(db, "u1", n.id)).toThrow(UserError);
    expect(() => updateUserNote(db, "u1", n.id, { title: "x", body: "" })).toThrow(UserError);
  });

  it("stops at the per-account limit", () => {
    const db = createTestDb();
    db.insert(userNote)
      .values(Array.from({ length: NOTES_PER_USER_MAX }, (_, i) => ({ id: `n${i}`, userId: "u1", title: `N${i}`, body: "", createdAt: t0, updatedAt: t0 })))
      .run();
    expect(() => createUserNote(db, "u1", { title: "Una di troppo", body: "" })).toThrow(UserError);
    expect(createUserNote(db, "u2", { title: "Altro account", body: "" }).userId).toBe("u2");
  });
});
