// src/appointments/calendarQueries.ts
// Reads which calendar a company books in.

export interface CalendarRow {
  event_type_id: number;
  title: string;
  duration_minutes: number;
  public_url: string;
}

// The calendar of a company in good standing, or null when it has none.
export async function getCalendar(database: D1Database, companyId: string): Promise<CalendarRow | null> {
  return database
    .prepare(
      `SELECT c.event_type_id, c.title, c.duration_minutes, c.public_url
       FROM calendars c JOIN companies co ON co.id = c.company_id AND co.status = 'active'
       WHERE c.company_id = ?`,
    )
    .bind(companyId)
    .first<CalendarRow>();
}
