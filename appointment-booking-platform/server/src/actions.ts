import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, eq } from "drizzle-orm";
import * as schema from "./schema";

const providerSchema = z.object({
  id: z.number(), name: z.string(), role: z.string(), location: z.string(),
  bio: z.string(), color: z.string(),
});
const serviceSchema = z.object({
  id: z.number(), providerId: z.number(), name: z.string(),
  durationMin: z.number(), priceNgn: z.number(),
});
const availabilitySchema = z.object({
  id: z.number(), providerId: z.number(), weekday: z.number(),
  startMin: z.number(), endMin: z.number(),
});
const bookingSchema = z.object({
  id: z.number(), providerId: z.number(), serviceId: z.number(),
  clientName: z.string(), contact: z.string(), date: z.string(),
  startMin: z.number(), durationMin: z.number(),
  status: z.enum(["confirmed", "completed", "cancelled"]), notes: z.string(),
});

async function ensureSeed(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const existing = await db.select().from(schema.providers).limit(1);
  if (existing.length > 0) return;
  const seed: Array<{
    name: string; role: string; location: string; bio: string; color: string;
    services: Array<[string, number, number]>;
    days: number[]; start: number; end: number;
  }> = [
    {
      name: "Adaeze Okafor", role: "Hair stylist · Luxe Locks Studio", location: "Lekki Phase 1, Lagos",
      bio: "Braids, silk press and natural hair care. Gentle hands, honest timing — your slot starts when it says it starts.",
      color: "#0B5563",
      services: [["Knotless braids", 180, 25000], ["Silk press & trim", 90, 12000], ["Wash & treatment", 60, 8000]],
      days: [1, 2, 3, 4, 5, 6], start: 9 * 60, end: 18 * 60,
    },
    {
      name: "Dr. Tunde Bello", role: "General practitioner · MedCare Clinic", location: "Ikeja, Lagos",
      bio: "Family medicine, health checks and follow-ups. Bring previous results if you have them.",
      color: "#7A4A21",
      services: [["General consultation", 30, 15000], ["Full health check", 60, 45000], ["Follow-up review", 20, 8000]],
      days: [1, 2, 3, 4, 5], start: 8 * 60, end: 16 * 60,
    },
    {
      name: "Funmi Adeyemi", role: "Business consultant", location: "Online · Google Meet",
      bio: "Pricing, offers and client acquisition for small service businesses. Leave with a written action list.",
      color: "#4A3B78",
      services: [["Strategy session", 60, 40000], ["Offer & pricing audit", 45, 30000], ["Quick advice call", 30, 15000]],
      days: [1, 3, 5, 6], start: 10 * 60, end: 17 * 60,
    },
  ];
  for (const p of seed) {
    const [row] = await db.insert(schema.providers).values({
      name: p.name, role: p.role, location: p.location, bio: p.bio, color: p.color,
    }).returning();
    if (!row) continue;
    for (const [name, durationMin, priceNgn] of p.services) {
      await db.insert(schema.services).values({ providerId: row.id, name, durationMin, priceNgn });
    }
    for (const weekday of p.days) {
      await db.insert(schema.availability).values({ providerId: row.id, weekday, startMin: p.start, endMin: p.end });
    }
  }
}

function isOwner(ctx: Ctx): boolean {
  return ctx.viewer?.isOwner === true;
}
function requireOwner(ctx: Ctx) {
  if (!isOwner(ctx)) throw new Error("Only the platform owner can make provider changes.");
}

async function loadState(ctx: Ctx) {
  await ensureSeed(ctx);
  const db = ctx.db<typeof schema>();
  const [providers, services, availability, blocked, bookings] = await Promise.all([
    db.select().from(schema.providers).orderBy(asc(schema.providers.id)),
    db.select().from(schema.services).orderBy(asc(schema.services.id)),
    db.select().from(schema.availability).orderBy(asc(schema.availability.weekday)),
    db.select().from(schema.blockedDates).orderBy(asc(schema.blockedDates.date)),
    db.select().from(schema.bookings).orderBy(asc(schema.bookings.date), asc(schema.bookings.startMin)),
  ]);
  const owner = isOwner(ctx);
  return {
    isOwner: owner,
    providers: providers.map((p) => ({ id: p.id, name: p.name, role: p.role, location: p.location, bio: p.bio, color: p.color })),
    services,
    availability,
    blocked: blocked.map((b) => ({ id: b.id, providerId: b.providerId, date: b.date })),
    // Guests only need to know which slots are busy; client details are owner-only.
    bookings: bookings.map((b) => ({
      id: b.id, providerId: b.providerId, serviceId: b.serviceId,
      clientName: owner ? b.clientName : "Booked",
      contact: owner ? b.contact : "",
      date: b.date, startMin: b.startMin, durationMin: b.durationMin,
      status: b.status, notes: owner ? b.notes : "",
    })),
  };
}

const stateResponse = z.object({
  isOwner: z.boolean(),
  providers: z.array(providerSchema),
  services: z.array(serviceSchema),
  availability: z.array(availabilitySchema),
  blocked: z.array(z.object({ id: z.number(), providerId: z.number(), date: z.string() })),
  bookings: z.array(bookingSchema),
});

export const Actions = {
  getState: defineAction({
    description: "Returns all providers, services, weekly availability, blocked dates and bookings.",
    request: z.object({}),
    response: stateResponse,
    async handler(ctx) {
      return loadState(ctx);
    },
  }),

  createBooking: defineAction({
    description: "Books a time slot with a provider, rejecting slots outside availability or already taken.",
    request: z.object({
      providerId: z.number().int().positive(),
      serviceId: z.number().int().positive(),
      clientName: z.string().trim().min(1).max(80),
      contact: z.string().trim().min(3).max(80),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      startMin: z.number().int().min(0).max(1439),
      notes: z.string().trim().max(300).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [service] = await db.select().from(schema.services).where(eq(schema.services.id, args.serviceId));
      if (!service || service.providerId !== args.providerId) throw new Error("That service is not offered by this provider.");
      const weekday = new Date(`${args.date}T12:00:00Z`).getUTCDay();
      const windows = await db.select().from(schema.availability).where(eq(schema.availability.providerId, args.providerId));
      const fits = windows.some((w) => w.weekday === weekday && args.startMin >= w.startMin && args.startMin + service.durationMin <= w.endMin);
      if (!fits) throw new Error("That time is outside the provider's availability.");
      const blocked = await db.select().from(schema.blockedDates).where(eq(schema.blockedDates.providerId, args.providerId));
      if (blocked.some((b) => b.date === args.date)) throw new Error("The provider is unavailable that day.");
      const sameDay = await db.select().from(schema.bookings).where(eq(schema.bookings.providerId, args.providerId));
      const clash = sameDay.some((b) => b.date === args.date && b.status !== "cancelled"
        && args.startMin < b.startMin + b.durationMin && b.startMin < args.startMin + service.durationMin);
      if (clash) throw new Error("That slot was just taken — pick another time.");
      const [row] = await db.insert(schema.bookings).values({
        providerId: args.providerId, serviceId: args.serviceId, clientName: args.clientName,
        contact: args.contact, date: args.date, startMin: args.startMin,
        durationMin: service.durationMin, status: "confirmed", notes: args.notes,
      }).returning();
      if (!row) throw new Error("Booking failed, please try again.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  setBookingStatus: defineAction({
    description: "Marks a booking confirmed, completed or cancelled.",
    request: z.object({
      id: z.number().int().positive(),
      status: z.enum(["confirmed", "completed", "cancelled"]),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      await db.update(schema.bookings).set({ status: args.status }).where(eq(schema.bookings.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addProvider: defineAction({
    description: "Adds a new service provider with weekday availability.",
    request: z.object({
      name: z.string().trim().min(1).max(80),
      role: z.string().trim().min(1).max(100),
      location: z.string().trim().min(1).max(100),
      bio: z.string().trim().max(300).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const colors = ["#0B5563", "#7A4A21", "#4A3B78", "#8C2D4F", "#2F5D33"];
      const count = (await db.select().from(schema.providers)).length;
      const [row] = await db.insert(schema.providers).values({
        ...args, color: colors[count % colors.length] ?? "#0B5563",
      }).returning();
      if (!row) throw new Error("Could not add provider.");
      for (const weekday of [1, 2, 3, 4, 5]) {
        await db.insert(schema.availability).values({ providerId: row.id, weekday, startMin: 9 * 60, endMin: 17 * 60 });
      }
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  addService: defineAction({
    description: "Adds a bookable service to a provider.",
    request: z.object({
      providerId: z.number().int().positive(),
      name: z.string().trim().min(1).max(80),
      durationMin: z.number().int().min(10).max(480),
      priceNgn: z.number().int().min(0).max(10000000),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [row] = await db.insert(schema.services).values(args).returning();
      if (!row) throw new Error("Could not add service.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  deleteService: defineAction({
    description: "Removes a service from a provider's menu.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.services).where(eq(schema.services.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setAvailability: defineAction({
    description: "Replaces a provider's weekly availability windows.",
    request: z.object({
      providerId: z.number().int().positive(),
      windows: z.array(z.object({
        weekday: z.number().int().min(0).max(6),
        startMin: z.number().int().min(0).max(1439),
        endMin: z.number().int().min(1).max(1440),
      })).max(7),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      for (const w of args.windows) {
        if (w.endMin <= w.startMin) throw new Error("Closing time must be after opening time.");
      }
      await db.delete(schema.availability).where(eq(schema.availability.providerId, args.providerId));
      for (const w of args.windows) {
        await db.insert(schema.availability).values({ providerId: args.providerId, ...w });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  toggleBlockedDate: defineAction({
    description: "Blocks or unblocks a whole date for a provider (time off).",
    request: z.object({
      providerId: z.number().int().positive(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
    response: z.object({ blocked: z.boolean() }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.blockedDates).where(eq(schema.blockedDates.providerId, args.providerId));
      const found = rows.find((r) => r.date === args.date);
      if (found) {
        await db.delete(schema.blockedDates).where(eq(schema.blockedDates.id, found.id));
        ctx.invalidateQueries();
        return { blocked: false };
      }
      await db.insert(schema.blockedDates).values({ providerId: args.providerId, date: args.date });
      ctx.invalidateQueries();
      return { blocked: true };
    },
  }),
} satisfies ActionsModule;
