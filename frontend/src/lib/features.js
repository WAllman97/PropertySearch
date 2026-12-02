import { useEffect, useState } from "react";
import { supabase } from "./supabaseClient";

// Features being tried out (migration 048): switched on from /admin, and
// always on for admins so they can demo them. Read once per page load.
// Before 048, or on any error, everything reads as off.

let cached = null;
// A different person signing in may see different switches.
supabase.auth.onAuthStateChange((event) => {
  if (event === "SIGNED_IN" || event === "SIGNED_OUT") cached = null;
});

export function loadFeatures() {
  if (!cached) {
    cached = supabase
      .rpc("my_features")
      .then(({ data, error }) => (error || !data ? {} : data))
      .catch(() => ({}));
  }
  return cached;
}

export function useFeatures() {
  const [features, setFeatures] = useState({});
  useEffect(() => {
    let current = true;
    loadFeatures().then((f) => current && setFeatures(f));
    return () => {
      current = false;
    };
  }, []);
  return features;
}

// After an admin flips a switch.
export function forgetFeatures() {
  cached = null;
}
