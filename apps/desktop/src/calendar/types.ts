// Calendar events as Derek uses them, whichever calendar they came from.

export type CallApp = "zoom" | "teams" | "meet" | "webex" | "other";

export interface Person {
  name?: string;
  /** Lower case. */
  email?: string;
  status?: "accepted" | "declined" | "tentative" | "needs-action";
  /** Set when the calendar itself says this is you (the Mac's Calendar does). */
  isMe?: boolean;
}

export interface CalendarEvent {
  /** Unique per occurrence: a weekly meeting has a different id each week. */
  id: string;
  /** The calendar's id for the meeting (the same for every occurrence). */
  uid: string;
  /** Which calendar it came from: a subscription link's id, or "mac". */
  source: string;
  title: string;
  /** Epoch milliseconds. */
  start: number;
  end: number;
  allDay: boolean;
  location?: string;
  /** The invite's text, as plain text. */
  description?: string;
  organizer?: Person;
  attendees: Person[];
  /** The link to join the call, when the invite has one. */
  joinUrl?: string;
  app?: CallApp;
  cancelled: boolean;
}

/** What the main window shows for an upcoming meeting. */
export interface EventSummary {
  id: string;
  title: string;
  start: number;
  end: number;
  app?: CallApp;
  client?: string;
  /** Other people in the meeting, by name where the invite has one. */
  people: string[];
}

/** What a meeting started from the calendar is filled in with. */
export interface MeetingPrefill {
  eventId: string;
  title: string;
  client?: string;
  /** The client came from a name you used before for these email domains, not a guess. */
  clientSure?: boolean;
  /** The invite, as a document Derek reads before the call. */
  doc?: { name: string; text: string };
}
