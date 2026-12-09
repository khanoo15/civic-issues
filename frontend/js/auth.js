// JWT kept in memory + sessionStorage
let _token = sessionStorage.getItem("cp_token") || null;
let _user = null;
try {
  const saved = sessionStorage.getItem("cp_user");
  if (saved) _user = JSON.parse(saved);
} catch {
  _user = null;
}

export function getToken() {
  return _token;
}

export function getUser() {
  return _user;
}

export function setSession(token, user) {
  _token = token;
  _user = user;
  sessionStorage.setItem("cp_token", token);
  sessionStorage.setItem("cp_user", JSON.stringify(user));
}

export function clearSession() {
  _token = null;
  _user = null;
  sessionStorage.removeItem("cp_token");
  sessionStorage.removeItem("cp_user");
}

export function isLoggedIn() {
  return Boolean(_token && _user);
}
