# Restaurant App

Restaurant App is an Expo and React Native academic MVP. Fastify serves the API, Better Auth handles sessions, Neon PostgreSQL stores the catalog and orders, and Paystack Test Mode provides hosted checkout.

## Fresh checkout

1. Use Node.js 24. Run `npm ci` at the project root and again inside `server/`.
2. Copy the root `.env.example` to `.env` and `server/.env.example` to `server/.env`. Fill in the local values. Keep database credentials, Better Auth secrets, and Paystack keys in the backend environment.
3. Follow the [backend setup](server/README.md) to prepare Neon in schema order and have an authorized database administrator provision runtime access. The backend guide also covers optional Paystack Test Mode setup.
4. From `server/`, run `npm start`, or `npm run dev` for watch mode.
5. At the project root, run `npx expo start`. The native `EXPO_PUBLIC_API_URL` must point to Fastify at an address the device can reach. For a physical phone on the same Wi-Fi, use `http://<computer-LAN-IP>:3000`. A phone's localhost refers to the phone itself. Reload Expo after changing the frontend environment.

Run `npx expo lint` and `npx tsc --noEmit` from the root. Run `npm test` and `npm run typecheck` from `server/`.
