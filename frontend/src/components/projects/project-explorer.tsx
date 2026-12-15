"use client";

import { useRef, useState } from "react";
import { Search } from "lucide-react";
import { EmptyState } from "@/components/shared/states";
import { Button, Input } from "@/components/ui/primitives";
import { searchProjects } from "@/lib/project-filters";
import { ProjectCard, type ProjectSummary } from "./portfolio-parts";

export function ProjectExplorer({ projects }: { projects: ProjectSummary[] }) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const results = searchProjects(projects, query);
  return (
    <>
      <div className="relative mt-7 max-w-md">
        <label htmlFor="project-search" className="sr-only">
          Tìm dự án theo tên, công nghệ hoặc mô tả
        </label>
        <Search
          size={18}
          aria-hidden="true"
          className="text-muted pointer-events-none absolute top-1/2 left-4 -translate-y-1/2"
        />
        <Input
          ref={input}
          id="project-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Tìm: FastAPI, Firebase, API…"
          className="pl-11"
        />
      </div>
      <p className="text-muted mt-5 text-sm" role="status">
        {results.length} mục phù hợp
      </p>
      {results.length ? (
        <div className="mt-5 grid gap-5 md:grid-cols-2">
          {results.map((project) => (
            <ProjectCard key={project.slug} project={project} />
          ))}
        </div>
      ) : (
        <div className="mt-5 max-w-xl">
          <EmptyState
            title="Không tìm thấy dự án"
            description="Thử từ khóa khác hoặc xóa ô tìm kiếm."
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setQuery("");
                  input.current?.focus();
                }}
              >
                Xóa tìm kiếm
              </Button>
            }
          />
        </div>
      )}
    </>
  );
}
