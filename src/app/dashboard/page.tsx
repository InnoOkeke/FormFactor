"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Copy,
  FolderPlus,
  Loader2,
  LogOut,
  Pencil,
  Trash2,
} from "lucide-react";
import { FormFactorLogo } from "@/components/brand/FormFactorLogo";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { getBackendClient, isBackendConfigured } from "@/lib/amplify-client";
import type {
  ManufacturingProcess,
  ProjectRecord,
  UnitSystem,
} from "@/lib/database.types";

interface SessionUser {
  id: string;
  email?: string | null;
  name?: string | null;
}

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Create project form state
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newUnits, setNewUnits] = useState<UnitSystem>("mm");
  const [newProcess, setNewProcess] = useState<ManufacturingProcess>("fdm");
  const [creating, setCreating] = useState(false);

  // Rename state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const loadProjects = useCallback(async () => {
    const backend = getBackendClient();
    const { data, error: queryErr } = await backend
      .from("projects")
      .select("*")
      .order("updated_at", { ascending: false });
    if (queryErr) {
      setError(`Failed to load projects (${queryErr.code || "ERROR"}): ${queryErr.message}`);
      return;
    }
    setProjects((data as ProjectRecord[]) || []);
  }, []);

  useEffect(() => {
    let active = true;
    async function init() {
      if (!isBackendConfigured()) {
        if (active) {
          setError(
            "Amplify Gen 3 backend is not configured in this environment. Start the local stack or deploy the backend."
          );
          setLoading(false);
        }
        return;
      }
      try {
        const backend = getBackendClient();
        const { data } = await backend.auth.getSession();
        if (!data?.session?.user) {
          router.replace("/auth?mode=signin");
          return;
        }
        if (active) {
          setUser(data.session.user);
        }
        await loadProjects();
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Failed to initialize workspace."
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    init();
    return () => {
      active = false;
    };
  }, [loadProjects, router]);

  async function handleCreateProject(event: React.FormEvent) {
    event.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const backend = getBackendClient();
      const { error: insertErr } = await backend
        .from("projects")
        .insert({
          name: newName.trim(),
          description: newDescription.trim() || null,
          default_units: newUnits,
          default_process: newProcess,
        })
        .select()
        .single();
      if (insertErr) {
        setError(`Could not create project: ${insertErr.message}`);
        return;
      }
      setNewName("");
      setNewDescription("");
      setShowCreate(false);
      await loadProjects();
    } finally {
      setCreating(false);
    }
  }

  async function handleRename(projectId: string) {
    if (!renameValue.trim()) return;
    setError(null);
    const backend = getBackendClient();
    const { error: updateErr } = await backend
      .from("projects")
      .update({ name: renameValue.trim(), updated_at: new Date().toISOString() })
      .eq("id", projectId);
    if (updateErr) {
      setError(`Could not rename project: ${updateErr.message}`);
      return;
    }
    setRenamingId(null);
    setRenameValue("");
    await loadProjects();
  }

  async function handleDuplicate(project: ProjectRecord) {
    setError(null);
    const backend = getBackendClient();
    const { error: dupErr } = await backend.from("projects").insert({
      name: `${project.name} (Copy)`,
      description: project.description,
      folder: project.folder,
      default_units: project.default_units,
      default_process: project.default_process,
    });
    if (dupErr) {
      setError(`Could not duplicate project: ${dupErr.message}`);
      return;
    }
    await loadProjects();
  }

  async function handleDelete(projectId: string) {
    setError(null);
    const backend = getBackendClient();
    const { error: delErr } = await backend
      .from("projects")
      .delete()
      .eq("id", projectId);
    if (delErr) {
      setError(`Could not delete project: ${delErr.message}`);
      return;
    }
    await loadProjects();
  }

  async function handleSignOut() {
    const backend = getBackendClient();
    await backend.auth.signOut();
    router.push("/auth?mode=signin");
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Top Bar */}
      <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <Link href="/">
              <FormFactorLogo size={24} />
            </Link>
            <span className="text-[var(--border-strong)]">/</span>
            <span className="text-xs font-tech tracking-wider text-[var(--text-secondary)]">
              PROJECTS
            </span>
          </div>

          <div className="flex items-center gap-3">
            {user && (
              <span className="hidden sm:inline text-xs font-tech text-[var(--text-muted)]">
                {user.email || user.name || user.id}
              </span>
            )}
            <ThemeToggle />
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-tech border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>SIGN OUT</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
        {/* Action Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[var(--border-subtle)]">
          <div>
            <h1 className="font-heading text-2xl font-bold tracking-tight">
              Engineering Projects
            </h1>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              All projects are private by default and stored in PostgreSQL with row-level security.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowCreate((prev) => !prev)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[var(--accent-primary)] text-[var(--text-on-accent)] hover:bg-[var(--accent-primary-hover)] transition-colors cursor-pointer"
          >
            <FolderPlus className="w-4 h-4" aria-hidden="true" />
            <span>New project</span>
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3.5 border border-[var(--status-failed-fg)] bg-[var(--status-failed-bg)] text-xs flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 text-[var(--status-failed-fg)] shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Create Project Form */}
        {showCreate && (
          <form
            onSubmit={handleCreateProject}
            className="border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 space-y-4"
          >
            <div className="text-xs font-tech uppercase tracking-wider text-[var(--accent-primary)] font-semibold">
              NEW PROJECT SPECIFICATION
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-tech text-[var(--text-secondary)]">
                  PROJECT NAME
                </label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Adjustable Desk Lamp — Rev A"
                  className="w-full px-3 py-2 text-sm border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-tech text-[var(--text-secondary)]">
                    DEFAULT UNITS
                  </label>
                  <select
                    value={newUnits}
                    onChange={(e) => setNewUnits(e.target.value as UnitSystem)}
                    className="w-full px-3 py-2 text-sm font-tech border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                  >
                    <option value="mm">mm (millimeters)</option>
                    <option value="cm">cm (centimeters)</option>
                    <option value="in">in (inches)</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-tech text-[var(--text-secondary)]">
                    PRIMARY PROCESS
                  </label>
                  <select
                    value={newProcess}
                    onChange={(e) =>
                      setNewProcess(e.target.value as ManufacturingProcess)
                    }
                    className="w-full px-3 py-2 text-sm font-tech border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                  >
                    <option value="fdm">FDM 3D Printing</option>
                    <option value="sla">SLA Resin Printing</option>
                    <option value="cnc">CNC (Planned Framework)</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-tech text-[var(--text-secondary)]">
                DESCRIPTION (OPTIONAL)
              </label>
              <textarea
                rows={2}
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="Brief engineering scope or product objective"
                className="w-full px-3 py-2 text-sm border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="submit"
                disabled={creating}
                className="px-4 py-2 text-xs font-semibold bg-[var(--accent-primary)] text-[var(--text-on-accent)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-50 cursor-pointer"
              >
                {creating ? "Creating…" : "Create project"}
              </button>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-3 py-2 text-xs border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {/* Project List */}
        {loading ? (
          <div className="py-16 flex items-center justify-center gap-2 text-xs font-tech text-[var(--text-muted)]">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading projects…</span>
          </div>
        ) : projects.length === 0 ? (
          <div className="border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-10 text-center space-y-3">
            <div className="text-xs font-tech tracking-wider text-[var(--text-muted)]">
              NO PROJECTS YET
            </div>
            <p className="text-sm text-[var(--text-secondary)] max-w-md mx-auto">
              Create your first project to start describing a physical product, refining
              engineering specifications, and generating real 3D CAD geometry.
            </p>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="mt-2 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[var(--accent-primary)] text-[var(--text-on-accent)] hover:bg-[var(--accent-primary-hover)] cursor-pointer"
            >
              <FolderPlus className="w-4 h-4" aria-hidden="true" />
              <span>Create first project</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {projects.map((project) => (
              <div
                key={project.id}
                className="border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    {renamingId === project.id ? (
                      <div className="flex items-center gap-1.5 flex-1">
                        <input
                          type="text"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          className="flex-1 px-2 py-1 text-sm border border-[var(--accent-primary)] bg-[var(--bg-canvas)]"
                        />
                        <button
                          type="button"
                          onClick={() => handleRename(project.id)}
                          className="px-2 py-1 text-xs font-semibold bg-[var(--accent-primary)] text-[var(--text-on-accent)] cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    ) : (
                      <Link
                        href={`/projects/${project.id}`}
                        className="font-heading text-base font-bold leading-snug hover:text-[var(--accent-primary)] transition-colors"
                      >
                        {project.name}
                      </Link>
                    )}
                    <span className="px-1.5 py-0.5 text-[11px] font-tech uppercase border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]">
                      {project.default_process} · {project.default_units}
                    </span>
                  </div>
                  {project.description && (
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      {project.description}
                    </p>
                  )}
                </div>

                <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
                  <Link
                    href={`/projects/${project.id}`}
                    className="px-2.5 py-1 text-xs font-tech font-semibold bg-[var(--accent-primary)] text-[var(--text-on-accent)] hover:bg-[var(--accent-primary-hover)] transition-colors"
                  >
                    OPEN STUDIO →
                  </Link>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      title="Rename project"
                      onClick={() => {
                        setRenamingId(project.id);
                        setRenameValue(project.name);
                      }}
                      className="p-1.5 border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Duplicate project"
                      onClick={() => handleDuplicate(project)}
                      className="p-1.5 border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Delete project"
                      onClick={() => handleDelete(project.id)}
                      className="p-1.5 border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--status-failed-fg)] hover:border-[var(--status-failed-fg)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
