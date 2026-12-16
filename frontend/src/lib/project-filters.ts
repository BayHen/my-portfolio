import type { Project } from "@/types/portfolio";

export function filterProjects(
  projects: Project[],
  technology: string,
  category: string,
): Project[] {
  return projects.filter(
    (project) =>
      (technology === "all" ||
        project.technologies.some((item) => item.name === technology)) &&
      (category === "all" || project.category === category),
  );
}

export function searchProjects<
  T extends Pick<Project, "title" | "summary" | "category" | "technologies">,
>(projects: T[], query: string): T[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return projects;
  return projects.filter((project) => {
    const haystack = [
      project.title,
      project.summary,
      project.category,
      ...project.technologies.map((item) => item.name),
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}
