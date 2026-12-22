// Starting lists for new boards. "kanban" is the default.
export const TEMPLATES = [
  { id: 'kanban', name: 'Simple Kanban', description: 'A plain flow from idea to done.', lists: ['Backlog', 'In Progress', 'Review', 'Done'] },
  { id: 'sprint', name: 'Sprint', description: 'Plan and ship one sprint at a time.', lists: ['Backlog', 'To Do', 'In Progress', 'In Review', 'Done'] },
  { id: 'bugs', name: 'Bug Tracker', description: 'Follow each bug from report to fix.', lists: ['Reported', 'Triaged', 'Fixing', 'Testing', 'Fixed'] },
  { id: 'content', name: 'Content Calendar', description: 'Move posts from idea to published.', lists: ['Ideas', 'Drafting', 'Editing', 'Scheduled', 'Published'] },
  { id: 'hiring', name: 'Hiring', description: 'Track candidates through each step.', lists: ['Applied', 'Phone Screen', 'Interview', 'Offer', 'Hired'] },
  { id: 'blank', name: 'Blank', description: 'No lists. Start from scratch.', lists: [] },
];

export const TEMPLATE_IDS = TEMPLATES.map((t) => t.id);
