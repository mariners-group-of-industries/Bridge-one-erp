"use client";

import { Check, ImagePlus, Lock } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Button, buttonClasses } from "@/components/ui/button";
import { Tabs } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { cn } from "@/lib/cn";
import { ApiClientError } from "@/lib/api/client";
import { entityMasterDataBreadcrumbs } from "../../breadcrumbs";
import { entityMasterDataPaths } from "../../paths";
import {
  BLOOD_GROUP_OPTIONS,
  GENDER_OPTIONS,
  RELIGION_OPTIONS,
  type CreateEmployeeInput,
} from "../schemas/employee.schema";
import type { ProfileTab } from "../actions/employee-actions";
import { employeeApi } from "../services/employee.api";
import { AddableSelect, Checkbox, EmptyBlock, Field, FormGrid, Input, Notice, Panel, Select, TextArea } from "./kit";
import { PROFILE_TABS } from "./UpdateProfileView";

const BREADCRUMBS = [
  ...entityMasterDataBreadcrumbs(entityMasterDataPaths.employee),
  { label: "New Employee", href: entityMasterDataPaths.employeeCreate },
];

type FieldErrors = Partial<Record<keyof CreateEmployeeInput, string>>;

const EMPTY: CreateEmployeeInput = {
  employeeCode: "", attendanceId: "", name: "", officeId: "",
  designation: "", hrPosition: "", department: "", departmentSection: "",
  employeeType: "", serviceCategory: "", employeePolicy: "", location: "",
  joiningDate: "", confirmationDate: "", terminationDate: "",
  mobile: "", email: "", officialContact: "",
  religion: "", gender: "", bloodGroup: "", dateOfBirth: "",
  fathersName: "", mothersName: "", nidNumber: "",
  presentAddress: "", permanentAddress: "",
  supervisor: "", lineManager: "",
  holdSalary: false, departmentApproval: false, isService: false,
  holdPayment: false, isReseller: false, isUser: false,
};

const FLAGS: [keyof CreateEmployeeInput, string][] = [
  ["holdSalary", "Hold Salary"],
  ["departmentApproval", "Department Approval"],
  ["isService", "Is Service"],
  ["holdPayment", "Hold Payment"],
  ["isReseller", "Reseller"],
  ["isUser", "User"],
];

// ─── Page ─────────────────────────────────────────────────────────────────────

export function CreateEmployeeView() {
  const router = useRouter();
  const [tab, setTab] = useState<ProfileTab>("personal-info");
  const [form, setForm] = useState<CreateEmployeeInput>(EMPTY);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState("");
  const { data: opts } = useResource("employee-form-options", employeeApi.formOptions);

  // Values typed with "add new" for the free-text masters.
  const [extra, setExtra] = useState<Record<"designation" | "hrPosition" | "department" | "departmentSection" | "serviceCategory" | "employeePolicy", string[]>>({
    designation: [],
    hrPosition: [],
    department: [],
    departmentSection: [],
    serviceCategory: [],
    employeePolicy: [],
  });

  const set = <K extends keyof CreateEmployeeInput>(key: K, value: CreateEmployeeInput[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  // Employee ID follows the office's series: picking an office fills in the next number,
  // unless the user has typed their own ID.
  const [autoCode, setAutoCode] = useState("");
  const [codeHint, setCodeHint] = useState("Select an office to fill in the next ID.");
  const codeRequest = useRef(0);

  const chooseOffice = async (officeId: string) => {
    set("officeId", officeId);
    const typedOwn = form.employeeCode.trim() !== "" && form.employeeCode !== autoCode;
    if (!officeId || typedOwn) return;
    const request = ++codeRequest.current;
    setCodeHint("Finding the next ID…");
    try {
      const { employeeCode } = await employeeApi.nextCode(officeId);
      if (request !== codeRequest.current) return;
      const code = employeeCode ?? "";
      setAutoCode(code);
      set("employeeCode", code);
      setCodeHint(code ? "Next ID for this office. You can change it." : "No IDs in this office yet. Type the first one.");
    } catch {
      if (request === codeRequest.current) setCodeHint("Could not fetch the next ID. Type it in.");
    }
  };

  const addable = (key: keyof typeof extra, label: string, base: string[] | undefined) => {
    const options = [...(base ?? []), ...extra[key]];
    return (
      <AddableSelect
        label={label}
        value={(form[key] as string) ?? ""}
        options={options}
        onChange={(value) => {
          set(key, value);
          if (value && !options.includes(value)) setExtra((prev) => ({ ...prev, [key]: [...prev[key], value] }));
        }}
      />
    );
  };

  const required: { key: keyof CreateEmployeeInput; label: string; done: boolean }[] = [
    { key: "employeeCode", label: "Employee ID", done: !!form.employeeCode.trim() },
    { key: "name", label: "Full name", done: !!form.name.trim() },
    { key: "officeId", label: "Office", done: !!form.officeId },
    { key: "joiningDate", label: "Joining date", done: !!form.joiningDate },
  ];

  const validate = (): boolean => {
    const e: FieldErrors = {};
    for (const item of required) if (!item.done) e[item.key] = "Required";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSubmit = async () => {
    if (!validate()) {
      setTab("personal-info");
      return;
    }
    setSubmitting(true);
    setServerError("");
    try {
      const created = await employeeApi.create(form);
      // Continue in the profile, where the remaining tabs can be filled in.
      router.push(`${entityMasterDataPaths.employeeProfile(created.id)}?tab=official-info`);
    } catch (err: unknown) {
      // Highlight the fields the server rejected and name them in the banner.
      const fieldErrors = err instanceof ApiClientError ? err.fieldErrors : {};
      const rejected = Object.entries(fieldErrors).filter(([, messages]) => messages?.length);
      if (rejected.length) {
        setErrors(Object.fromEntries(rejected.map(([key, messages]) => [key, messages[0]])) as FieldErrors);
        setTab("personal-info");
        setServerError(`Please correct: ${rejected.map(([, messages]) => messages[0]).join(" ")}`);
      } else {
        setServerError(err instanceof Error ? err.message : "Failed to create employee.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const text = (key: keyof CreateEmployeeInput, label: string, props: { type?: string; placeholder?: string; required?: boolean; span?: 2 } = {}) => (
    <Field label={label} required={props.required} error={errors[key]} span={props.span}>
      {(id) => (
        <Input
          id={id}
          type={props.type}
          placeholder={props.placeholder}
          aria-invalid={!!errors[key]}
          value={(form[key] as string) ?? ""}
          onChange={(e) => set(key, e.target.value)}
        />
      )}
    </Field>
  );

  const list = (key: keyof CreateEmployeeInput, label: string, options: readonly string[] | undefined) => (
    <Field label={label}>
      {(id) => <Select id={id} value={(form[key] as string) ?? ""} options={options ?? []} onChange={(e) => set(key, e.target.value)} />}
    </Field>
  );

  const actions = (
    <>
      <Link href={entityMasterDataPaths.employee} className={buttonClasses("secondary", "md")}>
        Cancel
      </Link>
      <Button variant="accent" loading={submitting} onClick={handleSubmit}>
        Save Employee
      </Button>
    </>
  );

  return (
    <PageContainer full>
      <PageHead
        title="New Employee"
        subtitle="Fields marked * are required. Everything else can be completed later from the profile."
        breadcrumbs={BREADCRUMBS}
        actions={actions}
      />

      <Tabs tabs={PROFILE_TABS} value={tab} onChange={setTab} label="Profile sections" className="mb-4">
        {tab !== "personal-info" && (
          <div className="pt-4">
            <EmptyBlock icon={<Lock />} title={`${PROFILE_TABS.find((t) => t.id === tab)?.label} opens after the employee is saved`}>
              <p>Fill in Personal Info and click Save Employee. The profile then opens on Official Info so you can complete the rest.</p>
              <Button size="sm" className="mt-3" onClick={() => setTab("personal-info")}>
                Back to Personal Info
              </Button>
            </EmptyBlock>
          </div>
        )}
      </Tabs>

      <form
        hidden={tab !== "personal-info"}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void handleSubmit();
        }}
        className="grid gap-4 pb-10 xl:grid-cols-[minmax(0,1fr)_18rem]"
      >
        <div className="flex min-w-0 flex-col gap-4">
          {serverError && <Notice tone="error">{serverError}</Notice>}

          <Panel title="Identity">
            <FormGrid cols={3}>
              <Field label="Employee ID" required error={errors.employeeCode} hint={codeHint}>
                {(id) => (
                  <Input
                    id={id}
                    inputMode="numeric"
                    placeholder="e.g. 10001"
                    aria-invalid={!!errors.employeeCode}
                    value={form.employeeCode}
                    onChange={(e) => set("employeeCode", e.target.value)}
                  />
                )}
              </Field>
              {text("name", "Full Name", { required: true, placeholder: "Employee full name" })}
              {text("attendanceId", "Attendance Device / Card No.", { placeholder: "e.g. 100120576" })}
            </FormGrid>
          </Panel>

          <Panel title="Position & Office">
            <FormGrid cols={3}>
              <Field label="Office" required error={errors.officeId}>
                {(id) => (
                  <Select
                    id={id}
                    value={form.officeId}
                    aria-invalid={!!errors.officeId}
                    options={(opts?.offices ?? []).map((o) => ({ value: o.id, label: o.name }))}
                    onChange={(e) => void chooseOffice(e.target.value)}
                  />
                )}
              </Field>
              {addable("designation", "Designation", opts?.designations)}
              {addable("hrPosition", "HR Position", opts?.hrPositions)}
              {addable("department", "Department", opts?.departments)}
              {addable("departmentSection", "Department Section", opts?.departmentSections)}
              {list("employeeType", "Employee Type", opts?.employeeTypes)}
              {addable("serviceCategory", "Service Category", opts?.serviceCategories)}
              {addable("employeePolicy", "Employee Policy", opts?.employeePolicies)}
              {text("location", "Location", { placeholder: "City / Area" })}
            </FormGrid>
          </Panel>

          <Panel title="Employment Dates">
            <FormGrid cols={3}>
              {text("joiningDate", "Joining Date", { type: "date", required: true })}
              {text("confirmationDate", "Confirmation Date", { type: "date" })}
              {text("terminationDate", "Termination Date", { type: "date" })}
            </FormGrid>
          </Panel>

          <Panel title="Contact">
            <FormGrid cols={3}>
              {text("mobile", "Mobile Number", { type: "tel", placeholder: "01XXXXXXXXX" })}
              {text("email", "Email", { type: "email", placeholder: "name@example.com" })}
              {text("officialContact", "Official Contact", { type: "tel" })}
            </FormGrid>
          </Panel>

          <Panel title="Personal Details">
            <FormGrid>
              {list("gender", "Gender", GENDER_OPTIONS)}
              {list("religion", "Religion", RELIGION_OPTIONS)}
              {list("bloodGroup", "Blood Group", BLOOD_GROUP_OPTIONS)}
              {text("dateOfBirth", "Date of Birth", { type: "date" })}
              {text("fathersName", "Father's Name", { span: 2 })}
              {text("mothersName", "Mother's Name", { span: 2 })}
              {text("nidNumber", "NID Number")}
              <div className="hidden lg:block lg:col-span-3" />
              <Field label="Present Address" span={2}>
                {(id) => <TextArea id={id} value={form.presentAddress ?? ""} onChange={(e) => set("presentAddress", e.target.value)} />}
              </Field>
              <Field label="Permanent Address" span={2}>
                {(id) => <TextArea id={id} value={form.permanentAddress ?? ""} onChange={(e) => set("permanentAddress", e.target.value)} />}
              </Field>
            </FormGrid>
          </Panel>

          <Panel title="Reporting Line">
            <FormGrid cols={3}>
              {list("supervisor", "Supervisor", opts?.supervisors)}
              {list("lineManager", "Line Manager", opts?.lineManagers)}
            </FormGrid>
          </Panel>

          <Panel title="Photo & Signature" description="JPEG or PNG.">
            <FormGrid cols={2}>
              {["Profile Image", "Signature"].map((label) => (
                <Field key={label} label={label}>
                  <label className="flex h-24 cursor-pointer flex-col items-center justify-center gap-1.5 rounded border border-dashed border-line-strong bg-canvas text-ink-faint transition-colors hover:border-accent hover:bg-accent-soft hover:text-accent-strong focus-within:border-accent focus-within:ring-2 focus-within:ring-accent-line">
                    <ImagePlus aria-hidden="true" className="size-5" />
                    <span className="text-xs">Click to choose a file</span>
                    <input type="file" accept="image/jpeg,image/png" className="sr-only" />
                  </label>
                </Field>
              ))}
            </FormGrid>
          </Panel>
        </div>

        <aside className="flex flex-col gap-4 xl:sticky xl:top-36 xl:self-start">
          <Panel title="Required">
            <ul className="flex flex-col gap-2 text-sm">
              {required.map((item) => (
                <li key={item.key} className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-4 items-center justify-center rounded-full border",
                      item.done ? "border-success bg-success text-white" : "border-line-strong",
                    )}
                  >
                    {item.done && <Check className="size-3" />}
                  </span>
                  <span className={item.done ? "text-ink" : "text-ink-muted"}>{item.label}</span>
                  <span className="sr-only">{item.done ? "(done)" : "(missing)"}</span>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title="Options">
            <div className="flex flex-col gap-2.5">
              {FLAGS.map(([key, label]) => (
                <Checkbox key={key} label={label} checked={form[key] as boolean} onChange={(e) => set(key, e.target.checked)} />
              ))}
            </div>
          </Panel>

          <div className="flex justify-end gap-2">{actions}</div>
        </aside>
        <button type="submit" hidden />
      </form>
    </PageContainer>
  );
}
