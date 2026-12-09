import { String } from "effect";

/**
 * What names a person on a list: their name, or their address while they have none, as a person
 * who signed in with an emailed link has until they set one.
 */
export const shownName = (person: { readonly name: string; readonly email: string }): string =>
  String.isEmpty(String.trim(person.name)) ? person.email : person.name;

/** Whether a person has a name of their own, so the list shows their address beside it. */
export const hasName = (person: { readonly name: string }): boolean =>
  String.isNonEmpty(String.trim(person.name));

/** The confirming button of the question a row asks, as a selector inside the row's selector. */
export const confirmButtonIn = (row: string): string => `${row} [data-confirm-button]`;

/** The button that asked a row's question, Remove or Revoke, inside the row's selector. */
export const rowActionIn = (row: string): string => `${row} [data-row-action]`;
