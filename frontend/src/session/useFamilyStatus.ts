import { useCallback, useEffect, useState } from "react";
import type {
  FamilyJoinAck,
  FamilyPerson,
  FamilyStatus,
  OpenTable,
} from "../../../shared/schemas";
import { serverConnection } from "../connection/connection";
import { phrase, t } from "../i18n";

const NOT_REQUIRED: FamilyStatus = { required: false, member: false };

const FAMILY_JOIN_MESSAGES: Record<
  Extract<FamilyJoinAck, { ok: false }>["reason"],
  string
> = {
  "not-signed-in": phrase("Sign in first, then enter the family code."),
  "wrong-code": phrase(
    "That family code isn't right. Ask the person who set up AnyCard for your family."
  ),
  "too-many-tries": phrase(
    "Too many wrong codes. Wait ten minutes, then try again."
  ),
  "bad-name": phrase("Enter a name of 1 to 24 characters."),
  "name-taken": phrase(
    "Someone in the family already uses that name. Pick another."
  ),
  unavailable: phrase("Joining isn't possible right now. Try again later."),
};

/**
 * Whether this connection may play online. The server says so when the
 * connection opens and again after signing in, out, or joining.
 */
export function useFamilyStatus(): {
  status: FamilyStatus;
  /** Every member, once this connection is in the family. */
  people: FamilyPerson[];
  /** Tables with people and a free seat, for members (everyone, sign-in off). */
  tables: OpenTable[];
  /** The server has said where this connection stands since it connected. */
  known: boolean;
  join: (code: string, name: string) => Promise<string | null>;
} {
  const [status, setStatus] = useState<FamilyStatus>(NOT_REQUIRED);
  const [people, setPeople] = useState<FamilyPerson[]>([]);
  const [tables, setTables] = useState<OpenTable[]>([]);
  const [known, setKnown] = useState(false);

  useEffect(
    () =>
      serverConnection.subscribe((event) => {
        if (event.name === "connect" || event.name === "disconnect") {
          setKnown(false);
        }
        if (event.name === "family:status") {
          setKnown(true);
          setStatus(event.payload);
          if (!event.payload.member) setPeople([]);
          if (event.payload.required && !event.payload.member) setTables([]);
        }
        if (event.name === "family:people") setPeople(event.payload.people);
        if (event.name === "family:tables") setTables(event.payload.tables);
      }),
    []
  );

  /** Resolves to the problem to show, or null once joined. */
  const join = useCallback(async (code: string, name: string) => {
    try {
      const ack = await serverConnection.request("family:join", { code, name });
      return ack.ok ? null : t(FAMILY_JOIN_MESSAGES[ack.reason]);
    } catch (error) {
      return error instanceof Error
        ? error.message
        : t(FAMILY_JOIN_MESSAGES.unavailable);
    }
  }, []);

  return { status, people, tables, known, join };
}
