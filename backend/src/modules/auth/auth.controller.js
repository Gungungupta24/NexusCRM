import { clearSessionCookie, setSessionCookie } from "../../utils/session.js";
import { getCurrentUser, loginUser, registerUser } from "./auth.service.js";

export async function register(req, res) {
  const user = await registerUser(req.validated.body);
  setSessionCookie(res, user.id); // registering also logs the user in
  res.status(201).json({ success: true, data: { user } });
}

export async function login(req, res) {
  const user = await loginUser(req.validated.body);
  setSessionCookie(res, user.id);
  res.json({ success: true, data: { user } });
}

// Idempotent: works (and returns 200) even if the user is already logged out.
export function logout(_req, res) {
  clearSessionCookie(res);
  res.json({ success: true, data: null });
}

export async function me(req, res) {
  try {
    res.json({ success: true, data: await getCurrentUser(req.auth.userId) });
  } catch (error) {
    // The token was valid but the user no longer exists: drop the dead cookie.
    if (error.statusCode === 401) clearSessionCookie(res);
    throw error;
  }
}
