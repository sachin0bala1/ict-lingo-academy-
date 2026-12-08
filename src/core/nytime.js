// Market times are shown in New York time, labelled "ET (New York)", with daylight saving
// handled by the IANA zone (PLAN §3.1 "Time", CU #2). Never a fixed UTC-5 offset.
import { DISPLAY_TIME_ZONE, DISPLAY_TIME_ZONE_LABEL } from '../config.js';

export const NY_TIME_LABEL = DISPLAY_TIME_ZONE_LABEL;

const HHMM = new Intl.DateTimeFormat('en-US', {
  timeZone: DISPLAY_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

// Epoch milliseconds -> "HH:MM" in New York.
export function formatNyTime(epochMs) {
  return HHMM.format(new Date(epochMs));
}
