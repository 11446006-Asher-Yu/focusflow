export function recallCampus(key) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? {}
  } catch {
    return {}
  }
}

export function rememberCampus(key, changes) {
  try {
    localStorage.setItem(key, JSON.stringify({ ...recallCampus(key), ...changes }))
  } catch {
    // The map and its activities still work when storage is disabled.
  }
}
