export type Task = {
  id: string;
  name: string;
  description?: string;
  status: "open" | "completed" | "archived";
  todaySeconds: number;
  totalSeconds: number;
  lastStartedAt?: string | null;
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
  revision?: number;
};
export type EntryPage = {
  entries: Entry[];
  pageSize: 50 | 100 | 200;
  totalCount: number;
  totalSeconds: number;
  snapshotAt: string;
  nextCursor: string | null;
};
export type DeviceInfo = {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
};
export type ResetDeviceAuthResult = {
  localCleared: boolean;
  serverRevoked: boolean;
  message: string;
};
export type ReportData = {
  rangeStart: string;
  rangeEnd: string;
  timezone: string;
  totalSeconds: number;
  workDays: number;
  maxDaySeconds: number;
  projectCount: number;
  taskCount: number;
  daily: { date: string; seconds: number }[];
  projects: { id: string; name: string; color: string; seconds: number }[];
  tasks: { id: string; name: string; project_id: string; project_name: string; seconds: number }[];
};
