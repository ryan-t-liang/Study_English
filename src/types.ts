export type Task = {
  id: string;
  name: string;
  description?: string;
  status: "open" | "completed" | "archived";
  todaySeconds: number;
  totalSeconds: number;
};
export type Project = {
  id: string;
  name: string;
  description?: string;
  color: string;
  status: "active" | "archived";
  tasks: Task[];
};
export type Running = {
  id: string;
  taskId: string;
  taskName: string;
  projectId: string;
  projectName: string;
  color: string;
  startedAt: string;
};
export type Dashboard = {
  projects: Project[];
  running: Running | null;
  todaySeconds: number;
  asOf: string;
};
export type Entry = {
  id: string;
  startedAt: string;
  endedAt: string | null;
  stopReason: string | null;
  note?: string;
  taskId: string;
  taskName: string;
  projectId: string;
  projectName: string;
  color: string;
};
