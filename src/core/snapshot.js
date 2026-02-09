export function createSnapshot({ runner, profile, startUrl, finalUrl, cookies, origins }) {
  return {
    meta: {
      runner,
      profile,
      capturedAt: new Date().toISOString(),
      startUrl,
      finalUrl,
    },
    cookies: cookies ?? [],
    origins: origins ?? [],
  };
}

export function updateSnapshot(existing, { cookies, origins }) {
  return {
    ...existing,
    meta: {
      ...existing.meta,
      updatedAt: new Date().toISOString(),
    },
    cookies: cookies ?? existing.cookies,
    origins: origins ?? existing.origins,
  };
}

export function normalizePuppeteerCookies(cdpCookies) {
  return cdpCookies.map((c) => ({
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path,
    expires: c.expires,
    httpOnly: c.httpOnly,
    secure: c.secure,
    sameSite: c.sameSite ?? 'None',
  }));
}

export function normalizePlaywrightState(storageState) {
  const cookies = (storageState.cookies ?? []).map((c) => ({
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path,
    expires: c.expires,
    httpOnly: c.httpOnly,
    secure: c.secure,
    sameSite: c.sameSite ?? 'None',
  }));

  const origins = (storageState.origins ?? []).map((o) => ({
    origin: o.origin,
    localStorage: o.localStorage ?? [],
  }));

  return { cookies, origins };
}
