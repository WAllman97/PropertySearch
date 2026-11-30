// A household's saved copy of an agent's listing (properties), shared by
// "send to matching buyers" (send-listing.js) and claiming a guest booking
// (buyer-signup.js, migration 041).
import { supabaseAdmin } from "./household.js";
import { listingKey } from "./listing.js";

// Statuses a household gave a property to say "not for us": don't re-add.
export const DISMISSED = ["ignored", "archived", "lost"];

// The household's row for this listing, matched by portal id so different
// URL forms of the same listing count as one.
export async function findProperty(listing, householdId) {
  const key = listingKey(listing.listing_url);
  const portalId = key.split(":")[1];
  const { data } = await supabaseAdmin
    .from("properties")
    .select("id, status, listing_url")
    .eq("household_id", householdId)
    .ilike("listing_url", `%${portalId}%`);
  return (data || []).find((p) => listingKey(p.listing_url) === key) || null;
}

export async function addToHouseholdList(listing, householdId) {
  const existing = await findProperty(listing, householdId);
  if (existing) return { property: existing, dismissed: DISMISSED.includes(existing.status) };

  const [source, portalId] = listingKey(listing.listing_url).split(":");
  const { data, error } = await supabaseAdmin
    .from("properties")
    .insert({
      household_id: householdId,
      source,
      listing_id: portalId,
      title: listing.address,
      address: listing.address,
      price: listing.price,
      initial_price: listing.price,
      bedrooms: listing.bedrooms,
      image_url: listing.image_url || "",
      listing_url: listing.listing_url,
      postcode: listing.postcode,
      property_type: listing.property_type,
      date_found: new Date().toISOString().split("T")[0],
    })
    .select("id, status")
    .single();

  if (error) {
    console.error("Could not add sent listing to properties:", error);
    return { property: null, dismissed: false };
  }
  return { property: data, dismissed: false };
}

