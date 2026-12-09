// Realistic mock API responses when config.USE_MOCK = true
const now = new Date();
const daysAgo = (d) => new Date(now.getTime() - d * 86400000).toISOString().replace(/\.\d{3}Z$/, "Z");

export const mockState = {
  departments: [
    { dept_id: 1, name: "Roads", contact_email: "roads@city.gov", is_active: 1 },
    { dept_id: 2, name: "Water Supply", contact_email: "water@city.gov", is_active: 1 },
    { dept_id: 3, name: "Drainage/Sewage", contact_email: "drainage@city.gov", is_active: 1 },
    { dept_id: 4, name: "Electricity", contact_email: "electricity@city.gov", is_active: 1 },
    { dept_id: 5, name: "Sanitation/Garbage", contact_email: "sanitation@city.gov", is_active: 1 },
    { dept_id: 6, name: "Streetlights", contact_email: "streetlights@city.gov", is_active: 1 },
  ],
  categories: [
    { category_id: 1, name: "Roads", dept_id: 1, dept_name: "Roads" },
    { category_id: 2, name: "Water Supply", dept_id: 2, dept_name: "Water Supply" },
    { category_id: 3, name: "Drainage/Sewage", dept_id: 3, dept_name: "Drainage/Sewage" },
    { category_id: 4, name: "Electricity", dept_id: 4, dept_name: "Electricity" },
    { category_id: 5, name: "Sanitation/Garbage", dept_id: 5, dept_name: "Sanitation/Garbage" },
    { category_id: 6, name: "Streetlights", dept_id: 6, dept_name: "Streetlights" },
    { category_id: 7, name: "Other", dept_id: null, dept_name: null },
  ],
  tickets: [
    {
      ticket_id: 1,
      citizen_id: 10,
      category_id: 1,
      category_name: "Roads",
      current_dept_id: 1,
      dept_name: "Roads",
      title: "Deep pothole near Main & 4th",
      description: "Large pothole causing vehicles to swerve.",
      measurement_value: 85,
      measurement_unit: "cm",
      latitude: 37.7749,
      longitude: -122.4194,
      address_text: "400 Main St",
      landmark: "Near Central Bank",
      status: "in_progress",
      report_count: 7,
      created_at: daysAgo(10),
      updated_at: daysAgo(1),
      resolved_at: null,
      timeline: [
        { type: "status", status: "submitted", timestamp: daysAgo(10) },
        { type: "handoff", label: "moved to Roads", timestamp: daysAgo(9) },
        { type: "status", status: "in_review", timestamp: daysAgo(7) },
        { type: "status", status: "in_progress", timestamp: daysAgo(2) },
      ],
    },
    {
      ticket_id: 2,
      citizen_id: 10,
      category_id: 2,
      category_name: "Water Supply",
      current_dept_id: 2,
      dept_name: "Water Supply",
      title: "Burst water main on Elm St",
      description: "Water gushing onto sidewalk since morning.",
      measurement_value: 2,
      measurement_unit: "m",
      latitude: 37.771,
      longitude: -122.422,
      address_text: "75 Elm St",
      landmark: "Corner Bakery",
      status: "resolved_pending",
      report_count: 5,
      created_at: daysAgo(8),
      updated_at: daysAgo(2),
      resolved_at: daysAgo(2),
      timeline: [
        { type: "status", status: "submitted", timestamp: daysAgo(8) },
        { type: "status", status: "in_progress", timestamp: daysAgo(5) },
        { type: "status", status: "resolved_pending", timestamp: daysAgo(2) },
      ],
    },
    {
      ticket_id: 3,
      citizen_id: 10,
      category_id: 7,
      category_name: "Other",
      category_other_text: "Parks & Forestry",
      current_dept_id: null,
      dept_name: null,
      title: "Fallen tree branch blocking footpath",
      description: "Large oak limb blocking pedestrian path.",
      measurement_value: 4,
      measurement_unit: "m",
      latitude: 37.79,
      longitude: -122.43,
      address_text: "15 Forest Dr",
      landmark: "Trailhead",
      status: "needs_triage",
      report_count: 2,
      created_at: daysAgo(2),
      updated_at: daysAgo(2),
      resolved_at: null,
      timeline: [{ type: "status", status: "needs_triage", timestamp: daysAgo(2) }],
    },
  ],
};

export async function mockRequest(path, options = {}) {
  await new Promise((r) => setTimeout(r, 150));
  if (path === "/public/tickets") {
    return {
      tickets: mockState.tickets.map((t) => ({
        ticket_id: t.ticket_id,
        category: t.category_name,
        title: t.title,
        status: t.status,
        report_count: t.report_count,
        created_at: t.created_at,
        timeline: t.timeline,
      })),
    };
  }
  if (path === "/public/stats") {
    return {
      open: 2,
      closed: 14,
      avg_resolution_days: 4.2,
      by_department: [
        { department: "Roads", open: 4, closed: 5, avg_resolution_days: 5.1 },
        { department: "Water Supply", open: 3, closed: 4, avg_resolution_days: 3.4 },
      ],
    };
  }
  if (path === "/categories") return { categories: mockState.categories };
  if (path === "/auth/request-otp") return { message: "OTP sent", demo_otp: "123456" };
  if (path === "/auth/verify-otp") {
    const body = JSON.parse(options.body || "{}");
    const email = (body.email || "").toLowerCase();
    let role = "citizen", dept_id = null, can_add_staff = 0;
    if (email.includes("super")) role = "super_admin";
    else if (email.includes("admin.roads")) { role = "dept_admin"; dept_id = 1; can_add_staff = 1; }
    else if (email.includes("admin.water")) { role = "dept_admin"; dept_id = 2; can_add_staff = 0; }
    else if (email.includes("staff")) { role = "staff"; dept_id = 1; }
    return {
      token: "mock-jwt-token",
      user: { user_id: 10, email, name: body.name || email.split("@")[0], role, dept_id, can_add_staff, is_active: 1 },
    };
  }
  if (path === "/tickets/mine") return { tickets: mockState.tickets };
  if (path.startsWith("/dept/tickets")) return { tickets: mockState.tickets.filter((t) => t.current_dept_id) };
  if (path === "/admin/departments") return { departments: mockState.departments };
  if (path === "/admin/triage") return { tickets: mockState.tickets.filter((t) => t.status === "needs_triage") };
  if (path === "/admin/dept-admins") return { dept_admins: [] };
  if (path === "/dept/staff") return { staff: [], can_add_staff: true };
  return {};
}
