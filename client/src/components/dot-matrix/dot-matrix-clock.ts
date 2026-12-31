import {
  joinAmbientClock,
  leaveAmbientClock,
  type AmbientClockClient,
} from "@/utils/ambientClock";

export type ClockClient = AmbientClockClient;

export function joinClock(client: ClockClient): void {
  joinAmbientClock(client);
}

export function leaveClock(client: ClockClient): void {
  leaveAmbientClock(client);
}
