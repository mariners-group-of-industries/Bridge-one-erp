import { get } from "@/features/rtm/server/routes";
import { calendarTerritoryFilters } from "@/features/rtm/server/calendar-territory.service";

export const GET = get((actor) => calendarTerritoryFilters(actor));
