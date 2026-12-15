import "server-only";
import {
  getProfile,
  listExperiences,
  listProjects,
  listTechnologies,
  type ProjectDoc,
  type TechnologyDoc,
} from "./content";
import { publicAssignments } from "./media";

function toPublicProject(
  item: ProjectDoc,
  technologies: TechnologyDoc[],
  media: Awaited<ReturnType<typeof publicAssignments>>,
) {
  const own = media.filter((entry) => entry.project_id === item.id);
  const image = (entry: (typeof own)[number]) => ({
    src: entry.asset.url,
    alt: entry.asset.alt,
  });
  const thumbnail = own.find((entry) => entry.slot === "project_thumbnail");
  const gallery = own.filter((entry) => entry.slot === "project_gallery");
  return {
    ...item,
    technologies: technologies.filter((technology) =>
      item.technology_ids.includes(technology.id),
    ),
    thumbnail: thumbnail ? image(thumbnail) : null,
    images: gallery.length ? gallery.map(image) : item.images,
  };
}

export async function publicProjects() {
  const [projects, technologies, media] = await Promise.all([
    listProjects(),
    listTechnologies(),
    publicAssignments(),
  ]);
  return projects
    .filter((item) => item.published_at)
    .sort(
      (a, b) => b.published_at!.localeCompare(a.published_at!) || b.id - a.id,
    )
    .map((item) => toPublicProject(item, technologies, media));
}

export async function publicProfile() {
  const profile = await getProfile();
  return profile?.published_at ? profile : null;
}

export async function publicExperiences() {
  return (await listExperiences()).filter((item) => item.published_at);
}

export async function publicTechnologies() {
  return (await listTechnologies()).sort(
    (a, b) =>
      a.category.localeCompare(b.category) || a.name.localeCompare(b.name),
  );
}

export { publicAssignments };
