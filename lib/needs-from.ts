/** Where a Needs you item came from, for the buttons that show one source at a time. */
export type From = "all" | "gmail" | "linear" | "other";

export function fromOf(item: any): Exclude<From, "all"> {
  const tool = item?.sources?.[0]?.tool;
  return tool === "gmail" || tool === "linear" ? tool : "other";
}

/** The items of one source, in the order they already had. */
export function fromOnly<T>(list: T[], from: From): T[] {
  return from === "all" ? list : list.filter((i) => fromOf(i) === from);
}

/** The buttons to show: All, Gmail and Linear always, and Other only when something came from elsewhere. */
export function fromButtons(list: any[]): { value: From; label: string; count: number }[] {
  const n = (f: From) => fromOnly(list, f).length, other = n("other");
  return [
    { value: "all", label: "All", count: list.length }, { value: "gmail", label: "Gmail", count: n("gmail") }, { value: "linear", label: "Linear", count: n("linear") },
    ...(other ? [{ value: "other" as From, label: "Other", count: other }] : []),
  ];
}
