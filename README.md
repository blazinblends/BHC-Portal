# BHC Portal — Production & Logistics

Web portal for Blazin' Hot Chicken spice & sauce orders (replaces the Google Sheets system once tested).

**Live:** https://portal.blazinhotchicken.com (also bhc-portal-omega.vercel.app) (auto-deploys on every push to `main`)

- **Database / login:** Supabase (`supabase/01_schema.sql`, then `supabase/02_seed.sql`)
- **Front end:** Vite + React, deployed on Vercel (build `npm run build`, output `dist`)

## Roles
- **Store** (user with a store code): New Order, My Orders (mark Received)
- **Production**: Order Board, To Prepare, Production List, Westlake Stock
- **Admin**: everything + cancel / edit / close any order, Store PARs, Products, Stores, Users

Only e-mails listed in **Admin → Users** can create a password and sign in.
