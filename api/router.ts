import { z } from "zod";
import { createRouter, publicQuery } from "./middleware";
import * as game from "./game/store";
import { TOLERANCES } from "@contracts/game";

const nameSchema = z.string().trim().min(1, "Enter your name").max(24, "Name is too long");
const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{4}$/, "Party code is 4 characters");
const playerIdSchema = z.string().uuid();

export const appRouter = createRouter({
  ping: publicQuery.query(() => ({ ok: true, ts: Date.now() })),

  game: createRouter({
    create: publicQuery
      .input(z.object({ name: nameSchema }))
      .mutation(({ input }) => game.createRoom(input.name)),

    join: publicQuery
      .input(z.object({ code: codeSchema, name: nameSchema }))
      .mutation(({ input }) => game.joinRoom(input.code, input.name)),

    state: publicQuery
      .input(z.object({ code: codeSchema, playerId: playerIdSchema }))
      .query(({ input }) => game.getState(input.code, input.playerId)),

    start: publicQuery
      .input(z.object({ playerId: playerIdSchema }))
      .mutation(({ input }) => game.startGame(input.playerId)),

    setPlaylist: publicQuery
      .input(z.object({ playerId: playerIdSchema, url: z.string().trim().min(1).max(300) }))
      .mutation(({ input }) => game.setPlaylist(input.playerId, input.url)),

    clearPlaylist: publicQuery
      .input(z.object({ playerId: playerIdSchema }))
      .mutation(({ input }) => game.clearPlaylist(input.playerId)),

    setTrackYear: publicQuery
      .input(
        z.object({
          playerId: playerIdSchema,
          index: z.number().int().min(0).max(500),
          year: z.number().int(),
        }),
      )
      .mutation(({ input }) => game.setTrackYear(input.playerId, input.index, input.year)),

    setAudioMode: publicQuery
      .input(z.object({ playerId: playerIdSchema, mode: z.enum(["preview", "youtube"]) }))
      .mutation(({ input }) => game.setAudioMode(input.playerId, input.mode)),

    suggest: publicQuery
      .input(
        z.object({
          playerId: playerIdSchema,
          field: z.enum(["title", "artist"]),
          q: z.string().trim().min(2).max(60),
        }),
      )
      .query(({ input }) => game.suggest(input.playerId, input.field, input.q)),

    guess: publicQuery
      .input(
        z.object({
          playerId: playerIdSchema,
          title: z.string().trim().min(1, "Song name required"),
          artist: z.string().trim().min(1, "Artist required"),
          year: z
            .string()
            .trim()
            .regex(/^\d{4}$/, "Enter a 4-digit year"),
          tolerance: z.enum(TOLERANCES as [string, ...string[]]),
        }),
      )
      .mutation(({ input }) =>
        game.submitGuess(input.playerId, {
          title: input.title,
          artist: input.artist,
          year: parseInt(input.year, 10),
          tolerance: input.tolerance as "close" | "before" | "after",
        }),
      ),

    pass: publicQuery
      .input(z.object({ playerId: playerIdSchema }))
      .mutation(({ input }) => game.passTurn(input.playerId)),

    steal: publicQuery
      .input(z.object({ playerId: playerIdSchema }))
      .mutation(({ input }) => game.steal(input.playerId)),

    quit: publicQuery
      .input(z.object({ playerId: playerIdSchema }))
      .mutation(({ input }) => game.quit(input.playerId)),
  }),
});

export type AppRouter = typeof appRouter;
