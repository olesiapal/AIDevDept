import { create } from "zustand";

export const useAppStore = create((set) => ({
  selectedProjectId: null,
  view: "project",
  setSelectedProjectId: (projectId) => set({ selectedProjectId: projectId, view: "project" }),
  setView: (view) => set({ view })
}));

export const useEventStore = create((set) => ({
  events: [],
  pushEvent: (event) =>
    set((state) => ({
      events: [event, ...state.events].slice(0, 80)
    }))
}));
