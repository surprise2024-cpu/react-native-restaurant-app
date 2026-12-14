import { configureStore } from "@reduxjs/toolkit";

export const store = configureStore({
  // Keep state empty until the first feature needs a Redux slice.
  reducer: (state = {}) => state,
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
