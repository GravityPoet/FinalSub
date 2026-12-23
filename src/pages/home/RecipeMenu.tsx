import { useEffect, useRef, useState } from "react";
import { Bookmark, ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { useI18n, type TranslationKey } from "../../lib/i18n";
import type { TaskRecipe, TaskRecipeSnapshot } from "../../lib/tauri";

export interface BuiltInRecipe {
  id: string;
  name: string;
  description: string;
  snapshot: TaskRecipeSnapshot;
}

interface RecipeMenuProps {
  builtIn: BuiltInRecipe[];
  recipes: TaskRecipe[];
  onApply: (snapshot: TaskRecipeSnapshot, name: string) => void;
  onCreate: () => void;
  onRename: (recipe: TaskRecipe) => void;
  onDelete: (recipe: TaskRecipe) => void;
}

export function RecipeMenu({ builtIn, recipes, onApply, onCreate, onRename, onDelete }: RecipeMenuProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape);
    };
  }, [open]);

  const pick = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  return (
    <div ref={root} className="relative shrink-0" data-tauri-drag-region="false">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        aria-expanded={open}
        title={t("home.recipeTitle")}
        data-testid="recipes-dock-trigger"
        onClick={() => setOpen((value) => !value)}
      >
        <Bookmark size={14} />
        <span className="max-lg:sr-only">{t("home.recipeTitle")}</span>
        <ChevronDown size={13} className="opacity-60" />
      </Button>
      {open && (
        <section
          aria-label={t("home.recipeTitle")}
          className="popover absolute right-0 top-full z-50 mt-2 w-[22rem] max-w-[calc(100vw-2rem)] origin-top-right p-1.5 max-sm:-right-24"
        >
          <div className="max-h-[min(60vh,26rem)] overflow-y-auto">
            {builtIn.map((recipe) => (
              <button key={recipe.id} type="button" onClick={pick(() => onApply(recipe.snapshot, recipe.name))} className="menu-item items-start py-2">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{recipe.name}</span>
                  <span className="mt-0.5 block text-xs leading-[17px] text-text-tertiary">{recipe.description}</span>
                </span>
              </button>
            ))}
            {recipes.length > 0 && (
              <div className="mt-1 border-t border-border-subtle pt-1">
                {recipes.map((recipe) => (
                  <div key={recipe.id} className="group/recipe flex items-center gap-0.5">
                    <button type="button" onClick={pick(() => onApply(recipe.snapshot, recipe.name))} className="menu-item min-w-0 flex-1 py-2">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium" title={recipe.name}>{recipe.name}</span>
                        <span className="mt-0.5 block truncate text-xs text-text-tertiary">
                          {t(`tasks.type.${recipe.snapshot.task_type}` as TranslationKey)} · {recipe.snapshot.output_format.toUpperCase()}
                        </span>
                      </span>
                    </button>
                    <button type="button" onClick={pick(() => onRename(recipe))} title={t("home.renameRecipe")} aria-label={t("home.renameRecipe")} className="toolbar-icon-btn">
                      <Pencil size={14} />
                    </button>
                    <button type="button" onClick={pick(() => onDelete(recipe))} title={t("home.deleteRecipe")} aria-label={t("home.deleteRecipe")} className="toolbar-icon-btn hover:text-danger">
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="mt-1 border-t border-border-subtle pt-1">
            <button type="button" onClick={pick(onCreate)} className="menu-item">
              <Plus size={15} className="text-text-tertiary" />
              {t("home.saveCurrentRecipe")}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
