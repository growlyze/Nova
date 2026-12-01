import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api, type ObjectTypeDto } from "./api.js";

interface ObjectTypesContextValue {
  objectTypes: ObjectTypeDto[];
  loading: boolean;
  refresh: () => Promise<void>;
  getByName: (name: string) => ObjectTypeDto | undefined;
  getById: (id: string) => ObjectTypeDto | undefined;
}

const ObjectTypesContext = createContext<ObjectTypesContextValue | null>(null);

/**
 * Every object type (the seeded contact/company/deal/ticket/meeting, plus
 * anything a tenant creates later from Settings) is fetched once here and
 * shared by the sidebar (nav items), the Object Workspace (list/detail
 * columns), and the associate picker (resolving a record's objectTypeId back
 * to a name/label to link to) - there is no per-object-type frontend code.
 */
export function ObjectTypesProvider({ children }: { children: ReactNode }) {
  const [objectTypes, setObjectTypes] = useState<ObjectTypeDto[]>([]);
  const [loading, setLoading] = useState(true);

  async function refresh() {
    const result = await api.listObjectTypes();
    setObjectTypes(result);
  }

  useEffect(() => {
    refresh().finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const value: ObjectTypesContextValue = {
    objectTypes,
    loading,
    refresh,
    getByName: (name) => objectTypes.find((t) => t.name === name),
    getById: (id) => objectTypes.find((t) => t.id === id),
  };

  return <ObjectTypesContext.Provider value={value}>{children}</ObjectTypesContext.Provider>;
}

export function useObjectTypes(): ObjectTypesContextValue {
  const ctx = useContext(ObjectTypesContext);
  if (!ctx) throw new Error("useObjectTypes must be used within ObjectTypesProvider");
  return ctx;
}
