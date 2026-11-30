type Report = "triage" | "results";

export function reportCsvHref(report: Report, demo: boolean, filters = ""): string {
  const query = new URLSearchParams(filters);
  query.set("mode", demo ? "demo" : "real");
  return `/api/export/${report}?${query}`;
}

/** 화면에서 만든 링크만 모드를 대조한다. 직접 호출한 API는 현재 쿠키를 따른다. */
export function redirectStaleExport(
  page: "/" | "/items/import" | "/triage" | "/results",
  query: URLSearchParams,
  demo: boolean,
  filters: string | URLSearchParams = "",
  requireMode = false,
): Response | null {
  const modes = query.getAll("mode");
  if ((!requireMode && modes.length === 0) || (modes.length === 1 && modes[0] === (demo ? "demo" : "real"))) return null;
  const back = new URLSearchParams(filters);
  back.set("exportModeChanged", "1");
  return new Response(null, {
    status: 303,
    headers: { Location: `${page}?${back}`, "Cache-Control": "no-store" },
  });
}
