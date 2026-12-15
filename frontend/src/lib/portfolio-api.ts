import type {
  Experience,
  Profile,
  Project,
  SocialLink,
  Technology,
} from "@/types/portfolio";
import type { PublicMediaAssignment } from "@/types/media";
import {
  experiences as localExperiences,
  profile as localProfile,
  socialLinks as localSocialLinks,
} from "@/content/profile";
import {
  projects as localProjects,
  getProjectBySlug as getLocalProject,
  technologies as localTechnologies,
} from "@/content/projects";
import { isFirebaseConfigured } from "@/lib/firebase-config";
import {
  publicAssignments,
  publicExperiences,
  publicProfile,
  publicProjects,
  publicTechnologies,
} from "@/lib/server/public";

type ApiTechnology = { name: string; category: string; group: string | null };
type ApiImage = { src: string; alt: string };
type ApiProject = {
  slug: string;
  title: string;
  summary: string;
  description: string;
  category: string | null;
  status: string;
  is_featured: boolean;
  problem: string | null;
  goals: string[] | null;
  solution: string | null;
  responsibilities: string[] | null;
  architecture: string | null;
  features: string[] | null;
  challenges: string | null;
  testing: string | null;
  results: string | null;
  lessons_learned: string | null;
  repository_url: string | null;
  live_url: string | null;
  technologies: ApiTechnology[];
  images: ApiImage[];
  thumbnail?: ApiImage | null;
};

function mapTechnology(item: ApiTechnology): Technology {
  const category: Technology["category"] = [
    "language",
    "framework",
    "database",
    "tool",
  ].includes(item.category)
    ? (item.category as Technology["category"])
    : "tool";
  const group: Technology["group"] = [
    "Backend",
    "Frontend",
    "Database",
    "DevOps",
    "Tools",
  ].includes(item.group || "")
    ? (item.group as Technology["group"])
    : undefined;
  return { name: item.name, category, group };
}

function mapProject(item: ApiProject): Project {
  return {
    slug: item.slug,
    title: item.title,
    summary: item.summary,
    description: item.description,
    category: item.category || undefined,
    status: item.status,
    featured: item.is_featured,
    problem: item.problem || undefined,
    goals: item.goals || undefined,
    solution: item.solution || undefined,
    responsibilities: item.responsibilities || undefined,
    architecture: item.architecture || undefined,
    features: item.features || undefined,
    challenges: item.challenges || undefined,
    testing: item.testing || undefined,
    results: item.results || undefined,
    lessonsLearned: item.lessons_learned || undefined,
    repositoryUrl: item.repository_url || undefined,
    liveUrl: item.live_url || undefined,
    technologies: item.technologies.map(mapTechnology),
    thumbnail: item.thumbnail || item.images[0],
    screenshots: item.thumbnail ? item.images : item.images.slice(1),
    placeholder: false,
  };
}

export async function loadMediaAssignments(): Promise<PublicMediaAssignment[]> {
  if (!isFirebaseConfigured()) return [];
  return (await publicAssignments()) as PublicMediaAssignment[];
}

export async function loadProjects(featured?: boolean): Promise<Project[]> {
  if (!isFirebaseConfigured())
    return featured
      ? localProjects.filter((item) => item.featured)
      : localProjects;
  return (await publicProjects())
    .filter((item) => featured === undefined || item.is_featured === featured)
    .map(mapProject);
}

export async function loadProject(slug: string): Promise<Project | null> {
  if (!isFirebaseConfigured()) return getLocalProject(slug) || null;
  const item = (await publicProjects()).find((entry) => entry.slug === slug);
  return item ? mapProject(item) : null;
}

export async function loadTechnologies(): Promise<Technology[]> {
  if (!isFirebaseConfigured()) return localTechnologies;
  return (await publicTechnologies()).map(mapTechnology);
}

export async function loadProfile(): Promise<Profile | null> {
  if (!isFirebaseConfigured()) return localProfile;
  const item = await publicProfile();
  if (!item) return null;
  return {
    name: item.name,
    headline: item.headline,
    introduction: item.introduction || undefined,
    bio: item.bio,
    location: item.location || undefined,
    interests: item.interests,
    skills: item.skills,
    education: item.education as Profile["education"],
    resumeUrl: item.resume_url || undefined,
    publicEmail: item.public_email || undefined,
    placeholder: false,
  };
}

export async function loadSocialLinks(): Promise<SocialLink[]> {
  if (!isFirebaseConfigured()) return localSocialLinks;
  return (((await publicProfile())?.social_links || []) as SocialLink[])
    .filter((link) => /^https:\/\//.test(link.url))
    .map((link) => ({ ...link, placeholder: false }));
}

export async function loadExperiences(): Promise<Experience[]> {
  if (!isFirebaseConfigured()) return localExperiences;
  return (await publicExperiences()).map((item) => ({
    id: String(item.id),
    role: item.role,
    organization: item.organization,
    startDate: item.start_date,
    endDate: item.end_date || undefined,
    summary: item.summary,
    placeholder: false,
  }));
}
