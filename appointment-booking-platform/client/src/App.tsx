import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();

type State = ApiResponse<typeof api, "getState">;
type Provider = State["providers"][number];
type Booking = State["bookings"][number];

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function dateKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}
function parseKey(key: string): Date {
  return new Date(`${key}T12:00:00`);
}
function fmtTime(min: number): string {
  const h24 = Math.floor(min / 60);
  const m = min % 60;
  const suffix = h24 >= 12 ? "PM" : "AM";
  const h = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h}:${String(m).padStart(2, "0")} ${suffix}`;
}
function fmtDate(key: string): string {
  const d = parseKey(key);
  return `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}
function fmtPrice(n: number): string {
  return n === 0 ? "Free" : `₦${n.toLocaleString("en-NG")}`;
}
function initials(name: string): string {
  return name.replace(/^Dr\.\s*/, "").split(/\s+/).slice(0, 2).map((w) => w[0] ?? "").join("").toUpperCase();
}
function minToInput(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}
function inputToMin(v: string): number {
  const [h = 0, m = 0] = v.split(":").map(Number);
  return h * 60 + m;
}

export function App() {
  const queryClient = useQueryClient();
  const state = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}) });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });

  const [tab, setTab] = useState<"book" | "mine" | "studio">("book");
  const [providerId, setProviderId] = useState<number | null>(null);
  const [serviceId, setServiceId] = useState<number | null>(null);
  const [date, setDate] = useState<string>(() => dateKey(new Date()));
  const [slot, setSlot] = useState<number | null>(null);
  const [clientName, setClientName] = useState("");
  const [contact, setContact] = useState("");
  const [notes, setNotes] = useState("");
  const [formError, setFormError] = useState("");
  const [confirmed, setConfirmed] = useState<Booking | null>(null);

  const book = useMutation({
    mutationFn: (args: Parameters<typeof api.createBooking>[0]) => api.createBooking(args),
    onSuccess: (res, args) => {
      setConfirmed({
        id: res.id, providerId: args.providerId, serviceId: args.serviceId,
        clientName: args.clientName, contact: args.contact, date: args.date,
        startMin: args.startMin, durationMin: 0, status: "confirmed", notes: args.notes ?? "",
      });
      setSlot(null); setNotes(""); setFormError("");
      invalidate();
    },
    onError: (e) => setFormError(e instanceof Error ? e.message : "Booking failed."),
  });
  const setStatus = useMutation({
    mutationFn: (args: Parameters<typeof api.setBookingStatus>[0]) => api.setBookingStatus(args),
    onSuccess: invalidate,
    onError: () => {},
  });

  const data = state.data;
  const provider: Provider | undefined = data?.providers.find((p) => p.id === providerId) ?? data?.providers[0];
  const services = useMemo(
    () => (data && provider ? data.services.filter((s) => s.providerId === provider.id) : []),
    [data, provider],
  );
  const service = services.find((s) => s.id === serviceId) ?? services[0];

  const days = useMemo(() => {
    const out: string[] = [];
    const today = new Date();
    for (let i = 0; i < 14; i++) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
      out.push(dateKey(d));
    }
    return out;
  }, []);

  const slots = useMemo(() => {
    if (!data || !provider || !service) return [];
    const weekday = parseKey(date).getDay();
    const window = data.availability.find((a) => a.providerId === provider.id && a.weekday === weekday);
    if (!window) return [];
    if (data.blocked.some((b) => b.providerId === provider.id && b.date === date)) return [];
    const now = new Date();
    const isToday = date === dateKey(now);
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const taken = data.bookings.filter(
      (b) => b.providerId === provider.id && b.date === date && b.status !== "cancelled",
    );
    const out: Array<{ start: number; free: boolean }> = [];
    for (let s = window.startMin; s + service.durationMin <= window.endMin; s += 30) {
      const clash = taken.some((b) => s < b.startMin + b.durationMin && b.startMin < s + service.durationMin);
      out.push({ start: s, free: !clash && !(isToday && s <= nowMin) });
    }
    return out;
  }, [data, provider, service, date]);

  function submitBooking(e: FormEvent) {
    e.preventDefault();
    if (!provider || !service) return;
    if (slot === null) { setFormError("Pick a time slot first."); return; }
    if (!clientName.trim()) { setFormError("Enter your name so the provider knows who's coming."); return; }
    if (contact.trim().length < 3) { setFormError("Enter a phone number or email for confirmation."); return; }
    book.mutate({
      providerId: provider.id, serviceId: service.id, clientName: clientName.trim(),
      contact: contact.trim(), date, startMin: slot, notes: notes.trim(),
    });
  }

  const todayKey = dateKey(new Date());
  const upcoming = (data?.bookings ?? []).filter((b) => b.status === "confirmed" && b.date >= todayKey);
  const history = (data?.bookings ?? []).filter((b) => !(b.status === "confirmed" && b.date >= todayKey)).slice().reverse();

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto w-full max-w-3xl px-4 pb-28 pt-5">
        <header>
          <p className="text-sm font-semibold text-[var(--accent)]">Book a slot. Skip the phone tag.</p>
          <h1 className="font-display mt-1 text-3xl font-bold leading-tight">
            Appointments, without the back-and-forth.
          </h1>
          {data && (
            <p className="mt-2 text-sm text-[var(--dim)]">
              {data.providers.length} providers · {upcoming.filter((b) => b.date === todayKey).length} appointments today ·{" "}
              {upcoming.length} upcoming
            </p>
          )}
        </header>

        <nav aria-label="Views" className="mt-5 grid grid-cols-3 gap-1 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1">
          {([["book", "Book"], ["mine", "My bookings"], ["studio", "Provider studio"]] as const).map(([key, label]) => (
            <button
              key={key} type="button" onClick={() => setTab(key)} aria-pressed={tab === key}
              className={`rounded-xl px-2 py-2 text-sm font-semibold ${tab === key ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"}`}
            >
              {label}
            </button>
          ))}
        </nav>

        {state.isPending && <p className="py-16 text-center text-[var(--dim)]">Loading providers…</p>}
        {state.error && (
          <div className="py-16 text-center">
            <p className="text-[var(--dim)]">Couldn't load the booking platform.</p>
            <button type="button" onClick={() => state.refetch()} className="mt-3 rounded-xl bg-[var(--accent)] px-4 py-2 font-semibold text-[var(--on-accent)]">Try again</button>
          </div>
        )}

        {data && tab === "book" && (
          <>
            {confirmed && (
              <section aria-label="Booking confirmed" className="mt-5 rounded-2xl bg-[var(--accent)] p-5 text-[var(--on-accent)]">
                <p className="font-display text-xl font-bold">You're booked, {confirmed.clientName.split(" ")[0]} ✓</p>
                <p className="mt-1 text-sm opacity-90">
                  {data.services.find((s) => s.id === confirmed.serviceId)?.name} with{" "}
                  {data.providers.find((p) => p.id === confirmed.providerId)?.name} · {fmtDate(confirmed.date)} at {fmtTime(confirmed.startMin)}.
                  Confirmation goes to {confirmed.contact}.
                </p>
                <button type="button" onClick={() => { setConfirmed(null); setTab("mine"); }}
                  className="mt-3 rounded-xl bg-[var(--amber)] px-4 py-2 text-sm font-bold text-[#2a1c05]">
                  View my bookings
                </button>
              </section>
            )}

            <h2 className="font-display mt-7 text-lg font-bold">1 · Choose a provider</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              {data.providers.map((p) => (
                <button key={p.id} type="button" aria-pressed={provider?.id === p.id}
                  onClick={() => { setProviderId(p.id); setServiceId(null); setSlot(null); setConfirmed(null); }}
                  className={`rounded-2xl border p-4 text-left ${provider?.id === p.id ? "border-[var(--accent)] bg-[var(--surface)] ring-2 ring-[var(--accent)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
                  <span aria-hidden className="flex h-11 w-11 items-center justify-center rounded-full font-display text-sm font-bold text-white" style={{ backgroundColor: p.color }}>
                    {initials(p.name)}
                  </span>
                  <span className="font-display mt-3 block font-bold leading-snug">{p.name}</span>
                  <span className="mt-0.5 block text-xs text-[var(--dim)]">{p.role}</span>
                  <span className="mt-1 block text-xs text-[var(--dim)]">📍 {p.location}</span>
                </button>
              ))}
            </div>
            {provider && <p className="mt-3 text-sm text-[var(--dim)]">{provider.bio}</p>}

            <h2 className="font-display mt-7 text-lg font-bold">2 · Pick a service</h2>
            <div className="mt-3 grid gap-2">
              {services.map((s) => (
                <button key={s.id} type="button" aria-pressed={service?.id === s.id}
                  onClick={() => { setServiceId(s.id); setSlot(null); }}
                  className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left ${service?.id === s.id ? "border-[var(--accent)] bg-[var(--surface)] ring-2 ring-[var(--accent)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
                  <span>
                    <span className="block font-semibold">{s.name}</span>
                    <span className="text-xs text-[var(--dim)]">{s.durationMin} minutes</span>
                  </span>
                  <span className="font-display font-bold text-[var(--accent)]">{fmtPrice(s.priceNgn)}</span>
                </button>
              ))}
              {services.length === 0 && <p className="text-sm text-[var(--dim)]">This provider hasn't added services yet — add some in Provider studio.</p>}
            </div>

            <h2 className="font-display mt-7 text-lg font-bold">3 · Pick a day &amp; time</h2>
            <div className="mt-3 grid grid-cols-7 gap-1.5" role="group" aria-label="Choose a day">
              {days.map((key) => {
                const d = parseKey(key);
                const open = provider ? data.availability.some((a) => a.providerId === provider.id && a.weekday === d.getDay())
                  && !data.blocked.some((b) => b.providerId === provider.id && b.date === key) : false;
                return (
                  <button key={key} type="button" disabled={!open} aria-pressed={date === key}
                    aria-label={`${fmtDate(key)}${open ? "" : " (unavailable)"}`}
                    onClick={() => { setDate(key); setSlot(null); }}
                    className={`rounded-xl border px-1 py-2 text-center ${date === key ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]" : "border-[var(--border)] bg-[var(--surface)]"} ${open ? "" : "opacity-35"}`}>
                    <span className="block text-[11px] font-semibold uppercase">{WEEKDAYS[d.getDay()]}</span>
                    <span className="font-display block text-base font-bold">{d.getDate()}</span>
                    <span className="block text-[11px] opacity-70">{MONTHS[d.getMonth()]}</span>
                  </button>
                );
              })}
            </div>

            {slots.length === 0 ? (
              <p className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
                No slots on {fmtDate(date)} — the provider is closed or fully booked. Try another day.
              </p>
            ) : (
              <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-5" role="group" aria-label="Choose a time">
                {slots.map(({ start, free }) => (
                  <button key={start} type="button" disabled={!free} aria-pressed={slot === start}
                    aria-label={`${fmtTime(start)}${free ? "" : " (taken)"}`}
                    onClick={() => setSlot(start)}
                    className={`rounded-xl border px-2 py-2.5 text-sm font-semibold ${slot === start ? "border-[var(--amber)] bg-[var(--amber)] text-[#2a1c05]" : "border-[var(--border)] bg-[var(--surface)]"} ${free ? "" : "opacity-35 line-through"}`}>
                    {fmtTime(start)}
                  </button>
                ))}
              </div>
            )}

            <h2 className="font-display mt-7 text-lg font-bold">4 · Your details</h2>
            <form onSubmit={submitBooking} className="mt-3 grid gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <div>
                <label htmlFor="client-name" className="text-sm font-semibold">Full name</label>
                <input {...FIELDS.createBooking.clientName} id="client-name" value={clientName} onChange={(e) => setClientName(e.target.value)}
                  placeholder="e.g. Chiamaka Eze" autoComplete="name"
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
              </div>
              <div>
                <label htmlFor="client-contact" className="text-sm font-semibold">Phone or email</label>
                <input {...FIELDS.createBooking.contact} id="client-contact" value={contact} onChange={(e) => setContact(e.target.value)}
                  placeholder="0803 000 0000" autoComplete="tel"
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
              </div>
              <div>
                <label htmlFor="client-notes" className="text-sm font-semibold">Note for the provider <span className="font-normal text-[var(--dim)]">(optional)</span></label>
                <input {...FIELDS.createBooking.notes} id="client-notes" value={notes} onChange={(e) => setNotes(e.target.value)}
                  placeholder="Anything they should know?"
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
              </div>
              {provider && service && (
                <p className="text-sm text-[var(--dim)]">
                  {service.name} with {provider.name} · {fmtDate(date)}{slot !== null ? ` at ${fmtTime(slot)}` : " — pick a time above"} · {fmtPrice(service.priceNgn)}
                </p>
              )}
              {formError && <p role="alert" className="text-sm font-semibold text-red-600 dark:text-red-400">{formError}</p>}
              <button type="submit" disabled={book.isPending}
                className="rounded-xl bg-[var(--amber)] px-4 py-3 font-display text-base font-bold text-[#2a1c05] disabled:opacity-60">
                {book.isPending ? "Booking…" : "Confirm booking"}
              </button>
            </form>
          </>
        )}

        {data && tab === "mine" && (
          <section className="mt-6">
            <h2 className="font-display text-lg font-bold">Upcoming</h2>
            <div className="mt-3 grid gap-3">
              {upcoming.map((b) => (
                <BookingCard key={b.id} booking={b} data={data}
                  actions={data.isOwner ? <button type="button" onClick={() => setStatus.mutate({ id: b.id, status: "cancelled" })}
                    className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-semibold text-red-600 dark:text-red-400">Cancel</button> : undefined} />
              ))}
              {upcoming.length === 0 && (
                <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-center">
                  <p className="text-[var(--dim)]">No upcoming appointments.</p>
                  <button type="button" onClick={() => setTab("book")} className="mt-3 rounded-xl bg-[var(--accent)] px-4 py-2 font-semibold text-[var(--on-accent)]">Book one</button>
                </div>
              )}
            </div>
            {history.length > 0 && (
              <>
                <h2 className="font-display mt-8 text-lg font-bold">Past &amp; cancelled</h2>
                <div className="mt-3 grid gap-3 opacity-80">
                  {history.map((b) => <BookingCard key={b.id} booking={b} data={data} />)}
                </div>
              </>
            )}
          </section>
        )}

        {data && tab === "studio" && (data.isOwner ? (
          <Studio data={data} onChanged={invalidate} setStatus={(id, status) => setStatus.mutate({ id, status })} />
        ) : (
          <section className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <h2 className="font-display text-lg font-bold">Provider studio</h2>
            <p className="mt-2 text-sm text-[var(--dim)]">
              Providers manage availability, services and appointments here. Studio access is limited to the
              platform owner — clients can book from the Book tab, and other clients' contact details are never shown.
            </p>
          </section>
        ))}
      </main>
    </div>
  );
}

function BookingCard({ booking, data, actions }: { booking: Booking; data: State; actions?: React.ReactNode }) {
  const provider = data.providers.find((p) => p.id === booking.providerId);
  const service = data.services.find((s) => s.id === booking.serviceId);
  return (
    <article className="flex items-start justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="min-w-0">
        <p className="font-display font-bold">{service?.name ?? "Appointment"}</p>
        <p className="text-sm text-[var(--dim)]">{provider?.name} · {provider?.location}</p>
        <p className="mt-1 text-sm font-semibold">{fmtDate(booking.date)} · {fmtTime(booking.startMin)}–{fmtTime(booking.startMin + booking.durationMin)}</p>
        <p className="text-xs text-[var(--dim)]">{booking.clientName} · {booking.contact}{booking.notes ? ` · “${booking.notes}”` : ""}</p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-2">
        <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${booking.status === "confirmed" ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--border)] text-[var(--dim)]"}`}>
          {booking.status}
        </span>
        {actions}
      </div>
    </article>
  );
}

function Studio({ data, onChanged, setStatus }: {
  data: State; onChanged: () => void;
  setStatus: (id: number, status: Booking["status"]) => void;
}) {
  const [providerId, setProviderId] = useState<number | null>(null);
  const provider = data.providers.find((p) => p.id === providerId) ?? data.providers[0];
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : "Something failed.");
  const ok = (msg: string) => { setNotice(msg); setError(""); onChanged(); };

  const addService = useMutation({ mutationFn: (a: Parameters<typeof api.addService>[0]) => api.addService(a), onSuccess: () => ok("Service added."), onError: fail });
  const deleteService = useMutation({ mutationFn: (a: Parameters<typeof api.deleteService>[0]) => api.deleteService(a), onSuccess: () => ok("Service removed."), onError: fail });
  const setAvailability = useMutation({ mutationFn: (a: Parameters<typeof api.setAvailability>[0]) => api.setAvailability(a), onSuccess: () => ok("Availability saved — clients see the new hours immediately."), onError: fail });
  const toggleBlocked = useMutation({ mutationFn: (a: Parameters<typeof api.toggleBlockedDate>[0]) => api.toggleBlockedDate(a), onSuccess: (r) => ok(r.blocked ? "Day blocked off." : "Day reopened."), onError: fail });
  const addProvider = useMutation({
    mutationFn: (a: Parameters<typeof api.addProvider>[0]) => api.addProvider(a),
    onSuccess: (r) => { setProviderId(r.id); ok("Provider added with Mon–Fri 9–5 hours. Add services below."); },
    onError: fail,
  });

  const [svcName, setSvcName] = useState("");
  const [svcDuration, setSvcDuration] = useState("60");
  const [svcPrice, setSvcPrice] = useState("10000");
  const [blockDate, setBlockDate] = useState("");
  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState("");
  const [newLocation, setNewLocation] = useState("");

  // Local draft of weekly hours, seeded from server whenever provider changes.
  const serverWindows = provider ? data.availability.filter((a) => a.providerId === provider.id) : [];
  const [draft, setDraft] = useState<Array<{ open: boolean; start: string; end: string }> | null>(null);
  const [draftFor, setDraftFor] = useState<number | null>(null);
  if (provider && draftFor !== provider.id) {
    setDraftFor(provider.id);
    setDraft(WEEKDAYS.map((_, weekday) => {
      const w = serverWindows.find((a) => a.weekday === weekday);
      return w
        ? { open: true, start: minToInput(w.startMin), end: minToInput(w.endMin) }
        : { open: false, start: "09:00", end: "17:00" };
    }));
  }

  if (!provider) return <p className="mt-6 text-[var(--dim)]">No providers yet.</p>;
  const myServices = data.services.filter((s) => s.providerId === provider.id);
  const myBlocked = data.blocked.filter((b) => b.providerId === provider.id);
  const todayKey = dateKey(new Date());
  const myUpcoming = data.bookings.filter((b) => b.providerId === provider.id && b.status === "confirmed" && b.date >= todayKey);
  const revenue = myUpcoming.reduce((sum, b) => sum + (data.services.find((s) => s.id === b.serviceId)?.priceNgn ?? 0), 0);

  return (
    <section className="mt-6">
      <p className="text-sm text-[var(--dim)]">Role-based access: clients book from the Book tab; providers manage hours, services and appointments here.</p>
      <label htmlFor="studio-provider" className="mt-4 block text-sm font-semibold">Managing</label>
      <select id="studio-provider" value={provider.id} onChange={(e) => setProviderId(Number(e.target.value))}
        className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 font-semibold">
        {data.providers.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.role}</option>)}
      </select>

      {notice && <p role="status" className="mt-3 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-[var(--on-accent)]">{notice}</p>}
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-red-600 dark:text-red-400">{error}</p>}

      <div className="mt-5 grid grid-cols-3 gap-2 text-center">
        {[
          [String(myUpcoming.length), "upcoming"],
          [String(myUpcoming.filter((b) => b.date === todayKey).length), "today"],
          [fmtPrice(revenue), "booked value"],
        ].map(([value, label]) => (
          <div key={label} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-2 py-3">
            <p className="font-display text-lg font-bold">{value}</p>
            <p className="text-xs text-[var(--dim)]">{label}</p>
          </div>
        ))}
      </div>

      <h2 className="font-display mt-7 text-lg font-bold">Upcoming appointments</h2>
      <div className="mt-3 grid gap-3">
        {myUpcoming.map((b) => (
          <BookingCard key={b.id} booking={b} data={data} actions={
            <span className="flex gap-1.5">
              <button type="button" onClick={() => setStatus(b.id, "completed")}
                className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-sm font-semibold text-[var(--on-accent)]">Done</button>
              <button type="button" onClick={() => setStatus(b.id, "cancelled")}
                className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-semibold text-red-600 dark:text-red-400">Cancel</button>
            </span>
          } />
        ))}
        {myUpcoming.length === 0 && <p className="text-sm text-[var(--dim)]">Nothing booked yet for {provider.name}.</p>}
      </div>

      <h2 className="font-display mt-8 text-lg font-bold">Weekly availability</h2>
      <div className="mt-3 grid gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        {(draft ?? []).map((row, weekday) => (
          <div key={weekday} className="flex items-center gap-2">
            <label className="flex w-24 shrink-0 items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={row.open} aria-label={`Open on ${WEEKDAYS[weekday]}`}
                onChange={(e) => setDraft((d) => (d ?? []).map((r, i) => i === weekday ? { ...r, open: e.target.checked } : r))}
                className="h-5 w-5 accent-[#0b5563]" />
              {WEEKDAYS[weekday]}
            </label>
            <input type="time" value={row.start} disabled={!row.open} aria-label={`${WEEKDAYS[weekday]} opening time`}
              onChange={(e) => setDraft((d) => (d ?? []).map((r, i) => i === weekday ? { ...r, start: e.target.value } : r))}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 disabled:opacity-40" />
            <span aria-hidden className="text-[var(--dim)]">–</span>
            <input type="time" value={row.end} disabled={!row.open} aria-label={`${WEEKDAYS[weekday]} closing time`}
              onChange={(e) => setDraft((d) => (d ?? []).map((r, i) => i === weekday ? { ...r, end: e.target.value } : r))}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 disabled:opacity-40" />
          </div>
        ))}
        <button type="button" disabled={setAvailability.isPending}
          onClick={() => setAvailability.mutate({
            providerId: provider.id,
            windows: (draft ?? []).flatMap((row, weekday) => row.open
              ? [{ weekday, startMin: inputToMin(row.start), endMin: inputToMin(row.end) }] : []),
          })}
          className="mt-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 font-display font-bold text-[var(--on-accent)] disabled:opacity-60">
          {setAvailability.isPending ? "Saving…" : "Save availability"}
        </button>
      </div>

      <h2 className="font-display mt-8 text-lg font-bold">Time off</h2>
      <div className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="flex gap-2">
          <input type="date" value={blockDate} onChange={(e) => setBlockDate(e.target.value)} aria-label="Date to block off"
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
          <button type="button" disabled={!blockDate || toggleBlocked.isPending}
            onClick={() => toggleBlocked.mutate({ providerId: provider.id, date: blockDate })}
            className="shrink-0 rounded-xl bg-[var(--amber)] px-4 py-2.5 font-display font-bold text-[#2a1c05] disabled:opacity-50">
            Block day
          </button>
        </div>
        {myBlocked.length > 0 && (
          <ul className="mt-3 grid gap-1.5">
            {myBlocked.map((b) => (
              <li key={b.id} className="flex items-center justify-between text-sm">
                <span>{fmtDate(b.date)} — closed</span>
                <button type="button" onClick={() => toggleBlocked.mutate({ providerId: provider.id, date: b.date })}
                  aria-label={`Reopen ${fmtDate(b.date)}`}
                  className="rounded-lg border border-[var(--border)] px-3 py-1 font-semibold">Reopen</button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <h2 className="font-display mt-8 text-lg font-bold">Services</h2>
      <div className="mt-3 grid gap-2">
        {myServices.map((s) => (
          <div key={s.id} className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
            <span>
              <span className="block font-semibold">{s.name}</span>
              <span className="text-xs text-[var(--dim)]">{s.durationMin} min · {fmtPrice(s.priceNgn)}</span>
            </span>
            <button type="button" onClick={() => deleteService.mutate({ id: s.id })} aria-label={`Remove ${s.name}`}
              className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-semibold text-red-600 dark:text-red-400">Remove</button>
          </div>
        ))}
      </div>
      <form className="mt-3 grid gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!svcName.trim()) { setError("Give the service a name."); return; }
          addService.mutate({ providerId: provider.id, name: svcName.trim(), durationMin: Number(svcDuration) || 60, priceNgn: Number(svcPrice) || 0 });
          setSvcName("");
        }}>
        <label htmlFor="svc-name" className="text-sm font-semibold">Add a service</label>
        <input {...FIELDS.addService.name} id="svc-name" value={svcName} onChange={(e) => setSvcName(e.target.value)} placeholder="e.g. Beard trim"
          className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="svc-duration" className="text-xs font-semibold text-[var(--dim)]">Minutes</label>
            <input {...FIELDS.addService.durationMin} id="svc-duration" value={svcDuration} onChange={(e) => setSvcDuration(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
          </div>
          <div>
            <label htmlFor="svc-price" className="text-xs font-semibold text-[var(--dim)]">Price (₦)</label>
            <input {...FIELDS.addService.priceNgn} id="svc-price" value={svcPrice} onChange={(e) => setSvcPrice(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
          </div>
        </div>
        <button type="submit" disabled={addService.isPending}
          className="rounded-xl bg-[var(--accent)] px-4 py-2.5 font-display font-bold text-[var(--on-accent)] disabled:opacity-60">Add service</button>
      </form>

      <h2 className="font-display mt-8 text-lg font-bold">Add a provider</h2>
      <form className="mt-3 grid gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!newName.trim() || !newRole.trim() || !newLocation.trim()) { setError("Name, role and location are all needed for a new provider."); return; }
          addProvider.mutate({ name: newName.trim(), role: newRole.trim(), location: newLocation.trim(), bio: "" });
          setNewName(""); setNewRole(""); setNewLocation("");
        }}>
        <label htmlFor="prov-name" className="text-sm font-semibold">Name</label>
        <input {...FIELDS.addProvider.name} id="prov-name" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Ibrahim Musa"
          className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
        <label htmlFor="prov-role" className="text-sm font-semibold">Role / business</label>
        <input {...FIELDS.addProvider.role} id="prov-role" value={newRole} onChange={(e) => setNewRole(e.target.value)} placeholder="e.g. Barber · Sharp Cuts"
          className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
        <label htmlFor="prov-location" className="text-sm font-semibold">Location</label>
        <input {...FIELDS.addProvider.location} id="prov-location" value={newLocation} onChange={(e) => setNewLocation(e.target.value)} placeholder="e.g. Surulere, Lagos"
          className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5" />
        <button type="submit" disabled={addProvider.isPending}
          className="rounded-xl bg-[var(--amber)] px-4 py-2.5 font-display font-bold text-[#2a1c05] disabled:opacity-60">Add provider</button>
      </form>
    </section>
  );
}
