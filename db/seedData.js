// Realistic seed data for Real Estate Site Ledger
// Grounded in Pakistani plot development and construction workflow

export const SEED_SITES = [
  {
    id: "site-1",
    name: "Gulberg Greens — Sector B",
    nameUrdu: "گلبرگ گرینز — سیکٹر بی",
    code: "GGB",
    location: "Islamabad Highway, Near Korang Bridge",
    area: "45 Kanals (Subdivided into 1 Kanal & 10 Marla)",
    startDate: "2026-05-10",
    status: "active",
    description: "Earthwork, deep sewerage, boundary walling and main access road development."
  },
  {
    id: "site-2",
    name: "Pine Valley Commercial Enclave",
    nameUrdu: "پائن ویلی کمرشل انکلیو",
    code: "PVC",
    location: "Main Boulevard Express Avenue",
    area: "12 Kanals (Commercial 8 Marla & 4 Marla)",
    startDate: "2026-06-01",
    status: "active",
    description: "Basement excavation, retaining stone wall, underground electrical conduit."
  },
  {
    id: "site-3",
    name: "River Road Farmhouse Block A",
    nameUrdu: "ریور روڈ فارم ہاؤسز بلاک اے",
    code: "RRF",
    location: "River Bend Meadows, Simly Dam Link",
    area: "120 Kanals (Farmhouse plots 4 & 8 Kanal)",
    startDate: "2026-07-15",
    status: "active",
    description: "Land acquisition registry, perimeter trench, site office and tube-well bore."
  }
];

export const SEED_ACCOUNTS = [
  {
    id: "acc-1",
    name: "Al-Madina Cement & DG Khan Steel",
    nameUrdu: "المدینہ سیمنٹ اینڈ ڈی جی خان اسٹیل",
    category: "Cement & Steel",
    phone: "0300-5124890",
    person: "Haji Abdul Rehman",
    city: "I-9 Industrial Area, Islamabad",
    openingBalance: 0
  },
  {
    id: "acc-10",
    name: "Khan Cement Supplies",
    nameUrdu: "خان سیمنٹ سپلائیز",
    category: "Cement",
    phone: "0333-7766112",
    person: "Sher Zaman Khan",
    city: "Golra Road, Islamabad",
    openingBalance: 0
  },
  {
    id: "acc-11",
    name: "ABC Cement Depot",
    nameUrdu: "اے بی سی سیمنٹ ڈِپو",
    category: "Cement",
    phone: "0345-9988110",
    person: "Chaudhry Bilal",
    city: "Peshawar Road, Rawalpindi",
    openingBalance: 0
  },
  {
    id: "acc-2",
    name: "Bismillah Aggregate & Sand (Bajri/Rait)",
    nameUrdu: "بسم اللہ بجری، ریت و سپلائی",
    category: "Sand & Aggregate",
    phone: "0321-8841029",
    person: "Malik Naveed",
    city: "Taxila Quarry Supply Point",
    openingBalance: 0
  },
  {
    id: "acc-3",
    name: "Khan Excavators & Heavy Machinery",
    nameUrdu: "خان ایکسویٹرز اینڈ ہیوی مشینری",
    category: "Machinery",
    phone: "0333-5491122",
    person: "Sher Khan",
    city: "Tarnol Machinery Yard",
    openingBalance: 0
  },
  {
    id: "acc-4",
    name: "Ustad Aslam & Team (Masonry Contractor)",
    nameUrdu: "استاد اسلم اینڈ ٹیم (ٹھیکیدار چنائی و لیبر)",
    category: "Labour",
    phone: "0345-6677221",
    person: "Ustad Muhammad Aslam",
    city: "Rawalpindi",
    openingBalance: 0
  },
  {
    id: "acc-5",
    name: "Malik Dumper & Freight Transport",
    nameUrdu: "ملک ڈمپر و ٹرانسپورٹ سروس",
    category: "Transport",
    phone: "0302-7711244",
    person: "Malik Zubair",
    city: "Fateh Jang Road",
    openingBalance: 0
  },
  {
    id: "acc-6",
    name: "Irfan Electrical Works & Transformers",
    nameUrdu: "عرفان الیکٹرک ورکس اینڈ ٹرانسفارمرز",
    category: "Electrical",
    phone: "0313-9988220",
    person: "Mian Irfan",
    city: "College Road",
    openingBalance: 0
  },
  {
    id: "acc-7",
    name: "Engr. Tariq & Associates (Survey & Drawing)",
    nameUrdu: "انجینئر طارق اینڈ ایسوسی ایٹس (سروے و نقشہ جات)",
    category: "Legal / Land",
    phone: "0300-4433110",
    person: "Engr. Tariq Mehmood",
    city: "Blue Area, Islamabad",
    openingBalance: 0
  },
  {
    id: "acc-8",
    name: "Chaudhry Liaquat Ali (Land Seller & Registry)",
    nameUrdu: "چوہدری لیاقت علی (اراضی رجسٹری و پٹوار)",
    category: "Legal / Land",
    phone: "0321-3344556",
    person: "Chaudhry Liaquat",
    city: "Tehsil Office",
    openingBalance: 0
  },
  {
    id: "acc-9",
    name: "Daily Site Helpers & Munshi Cashbook",
    nameUrdu: "روزانہ دیہاڑی و چوکیدار عملہ (سائٹ کیش)",
    category: "Labour",
    phone: "0312-5500119",
    person: "Munshi Rasheed (Site Clerk)",
    city: "On-Site Office",
    openingBalance: 0
  }
];

export const SEED_EXPENSES = [
  // ================= SITE 1: Gulberg Greens — Sector B =================
  // CEMENT CATEGORY (Features multiple suppliers for the demo story!)
  {
    id: "exp-101",
    siteId: "site-1",
    supplierId: "acc-1", // Al-Madina Cement
    party: "Al-Madina Cement & DG Khan Steel",
    date: "2026-09-05",
    category: "Cement",
    particulars: "500 bags Bestway OPC Cement for boundary wall foundation",
    amount: 500000,
    paymentMode: "credit",
    billNo: "AMD-991",
    vehicleNo: "TK-482",
    quantity: "500",
    unit: "Bags",
    unitRate: 1000,
    document: { name: "Bilty_Receipt_AMD991.pdf", size: "245 KB", type: "pdf" },
    remarks: "Delivered to Main Gate storage shed. Unloaded by site helpers."
  },
  {
    id: "exp-102",
    siteId: "site-1",
    supplierId: "acc-10", // Khan Cement Supplies
    party: "Khan Cement Supplies",
    date: "2026-09-08",
    category: "Cement",
    particulars: "300 bags Falcon Brand Cement for road drainage culvert",
    amount: 300000,
    paymentMode: "credit",
    billNo: "KHN-C-102",
    vehicleNo: "LES-990",
    quantity: "300",
    unit: "Bags",
    unitRate: 1000,
    document: { name: "Delivery_Challan_KhanCement.jpg", size: "180 KB", type: "image" },
    remarks: "Delivered on urgent notice for culvert casting."
  },
  {
    id: "exp-103",
    siteId: "site-1",
    supplierId: "acc-11", // ABC Cement Depot
    party: "ABC Cement Depot",
    date: "2026-09-15",
    category: "Cement",
    particulars: "200 bags Fauji Cement for retaining plaster mix",
    amount: 210000,
    paymentMode: "credit",
    billNo: "ABC-440",
    vehicleNo: "RIP-702",
    quantity: "200",
    unit: "Bags",
    unitRate: 1050,
    document: { name: "Gate_Pass_ABC440.pdf", size: "310 KB", type: "pdf" },
    remarks: "Received and stamped by Munshi Rasheed."
  },
  {
    id: "exp-104",
    siteId: "site-1",
    supplierId: "acc-1", // Al-Madina Cement (additional transaction)
    party: "Al-Madina Cement & DG Khan Steel",
    date: "2026-09-22",
    category: "Cement",
    particulars: "400 bags OPC Cement for main boulevard curb casting",
    amount: 400000,
    paymentMode: "credit",
    billNo: "AMD-1044",
    vehicleNo: "ICT-331",
    quantity: "400",
    unit: "Bags",
    unitRate: 1000,
    document: { name: "Weighbridge_AMD1044.pdf", size: "195 KB", type: "pdf" },
    remarks: "Batch test slip attached."
  },

  // STEEL CATEGORY
  {
    id: "exp-105",
    siteId: "site-1",
    accountId: "acc-1", // Al-Madina Cement & DG Khan Steel
    date: "2026-08-15",
    category: "Steel",
    particulars: "Grade 60 Deformed Steel Bars 1/2\" & 3/8\" for structural pillars",
    amount: 1180000,
    paymentMode: "credit",
    billNo: "AMD-STL-88",
    vehicleNo: "KPK-904",
    quantity: "4.5",
    unit: "Tons",
    document: { name: "Steel_Mill_Test_Cert.pdf", size: "520 KB", type: "pdf" },
    remarks: "Mill test certificate verified by Engineer."
  },

  // SAND & AGGREGATE CATEGORY
  {
    id: "exp-106",
    siteId: "site-1",
    accountId: "acc-2", // Bismillah Aggregate & Sand
    date: "2026-08-08",
    category: "Sand & Aggregate",
    particulars: "Margalla Crushed Stone / Bajri 1/2 inch for concrete",
    amount: 565000,
    paymentMode: "credit",
    billNo: "BSM-401",
    vehicleNo: "Fleet Dumpers",
    quantity: "7,500",
    unit: "CFT",
    document: { name: "Quarry_Delivery_Slip.pdf", size: "140 KB", type: "pdf" },
    remarks: "Taxila quarry direct transit."
  },
  {
    id: "exp-107",
    siteId: "site-1",
    accountId: "acc-2",
    date: "2026-08-20",
    category: "Sand & Aggregate",
    particulars: "Lawrancepur Coarse Sand for masonry & plaster",
    amount: 840000,
    paymentMode: "credit",
    billNo: "BSM-488",
    vehicleNo: "Multiple Dumpers",
    quantity: "12,000",
    unit: "CFT",
    document: null,
    remarks: "Dumped in sector B stockyard."
  },

  // LABOUR CATEGORY
  {
    id: "exp-108",
    siteId: "site-1",
    accountId: "acc-4", // Ustad Aslam & Team
    date: "2026-07-10",
    category: "Labour",
    particulars: "Running bill for 1,400 RFT 9-inch brick boundary wall masonry",
    amount: 450000,
    paymentMode: "credit",
    billNo: "ASL-RUN-01",
    vehicleNo: "",
    quantity: "1,400",
    unit: "RFT",
    document: { name: "Measurement_Book_MB14.pdf", size: "890 KB", type: "pdf" },
    remarks: "Measurement sheet signed by consultant."
  },
  {
    id: "exp-109",
    siteId: "site-1",
    accountId: "acc-4", // Ustad Aslam
    date: "2026-08-28",
    category: "Labour",
    particulars: "Road curb stone fixing & box culvert shuttering labour",
    amount: 280000,
    paymentMode: "credit",
    billNo: "ASL-RUN-02",
    vehicleNo: "",
    quantity: "2",
    unit: "Culverts",
    document: null,
    remarks: "Second running bill."
  },
  {
    id: "exp-110",
    siteId: "site-1",
    accountId: "acc-9", // Daily site helpers
    date: "2026-09-10",
    category: "Labour",
    particulars: "Daily helpers & trench clearing muster roll wages",
    amount: 85000,
    paymentMode: "cash",
    billNo: "CW-SEP-1",
    vehicleNo: "",
    quantity: "10",
    unit: "Men (5 days)",
    document: null,
    remarks: "Paid by cash to Munshi Rasheed."
  },

  // MACHINERY CATEGORY
  {
    id: "exp-111",
    siteId: "site-1",
    accountId: "acc-3", // Khan Excavators
    date: "2026-06-15",
    category: "Machinery",
    particulars: "CAT 320 Excavator: Hill cutting, site grading and road clearing",
    amount: 540000,
    paymentMode: "credit",
    billNo: "KHN-M-88",
    vehicleNo: "EX-CAT320",
    quantity: "120",
    unit: "Hours @ 4,500",
    document: { name: "Excavator_Logbook.pdf", size: "340 KB", type: "pdf" },
    remarks: "Hour meter verified by Site Munshi."
  },
  {
    id: "exp-112",
    siteId: "site-1",
    accountId: "acc-3",
    date: "2026-07-20",
    category: "Machinery",
    particulars: "12-ton Dynapac Vibratory Road Roller: Sub-base road compaction",
    amount: 220000,
    paymentMode: "credit",
    billNo: "KHN-M-94",
    vehicleNo: "RL-DYNAPAC",
    quantity: "44",
    unit: "Hours @ 5,000",
    document: null,
    remarks: "Compaction approved by consultant."
  },
  {
    id: "exp-113",
    siteId: "site-1",
    accountId: "acc-3",
    date: "2026-08-10",
    category: "Machinery",
    particulars: "Trench excavation for 24-inch RCC sewerage storm line",
    amount: 315000,
    paymentMode: "credit",
    billNo: "KHN-M-112",
    vehicleNo: "EX-CAT320",
    quantity: "70",
    unit: "Hours @ 4,500",
    document: null,
    remarks: "Trench depth 10 feet."
  },

  // TRANSPORT CATEGORY
  {
    id: "exp-114",
    siteId: "site-1",
    accountId: "acc-5", // Malik Dumper
    date: "2026-06-25",
    category: "Transport",
    particulars: "10-wheel Dumper: Earth removal and filling low sectors",
    amount: 480000,
    paymentMode: "credit",
    billNo: "MLK-881",
    vehicleNo: "Fleet Dumpers",
    quantity: "80",
    unit: "Trips @ 6,000",
    document: { name: "Dumper_Trip_Slips.pdf", size: "410 KB", type: "pdf" },
    remarks: "Trip slips signed at entrance gate."
  },

  // ELECTRICAL CATEGORY
  {
    id: "exp-115",
    siteId: "site-1",
    accountId: "acc-6", // Irfan Electrical
    date: "2026-09-02",
    category: "Electrical",
    particulars: "4-inch underground electrical PVC conduits & pull boxes",
    amount: 380000,
    paymentMode: "credit",
    billNo: "IRF-302",
    vehicleNo: "SUZUKI-49",
    quantity: "2,200",
    unit: "Meters pipe",
    document: null,
    remarks: "Laid under main avenue footpath."
  },

  // SITE EXPENSES CATEGORY
  {
    id: "exp-116",
    siteId: "site-1",
    accountId: "acc-9",
    date: "2026-06-01",
    category: "Site Expenses",
    particulars: "Site office pre-fab container purchase & electrical setup",
    amount: 145000,
    paymentMode: "cash",
    billNo: "SO-101",
    vehicleNo: "",
    quantity: "1",
    unit: "Container",
    document: null,
    remarks: "Direct cash payment."
  },
  {
    id: "exp-117",
    siteId: "site-1",
    accountId: "acc-9",
    date: "2026-07-15",
    category: "Site Expenses",
    particulars: "High speed diesel fuel for on-site backup generator & dewatering pumps",
    amount: 92000,
    paymentMode: "cash",
    billNo: "PSO-890",
    vehicleNo: "",
    quantity: "350",
    unit: "Liters",
    document: null,
    remarks: "PSO fuel pump slip attached."
  },

  // LEGAL / LAND CATEGORY
  {
    id: "exp-118",
    siteId: "site-1",
    accountId: "acc-7", // Engr. Tariq
    date: "2026-05-15",
    category: "Legal / Land",
    particulars: "Topographic layout survey, boundary demarcation & master plan pegs",
    amount: 175000,
    paymentMode: "cash",
    billNo: "SRV-18",
    vehicleNo: "",
    quantity: "45",
    unit: "Kanals",
    document: { name: "Survey_Contour_Plan.pdf", size: "1.2 MB", type: "pdf" },
    remarks: "Survey signed and approved."
  },

  // ================= SITE 2: Pine Valley Commercial Enclave =================
  {
    id: "exp-201",
    siteId: "site-2",
    accountId: "acc-3",
    date: "2026-06-12",
    category: "Machinery",
    particulars: "Deep basement excavation for commercial plaza (18 ft depth)",
    amount: 820000,
    paymentMode: "credit",
    billNo: "KHN-M-98",
    vehicleNo: "EX-CAT320",
    quantity: "180",
    unit: "Hours @ 4,555",
    document: null,
    remarks: "Hard rock encounter."
  },
  {
    id: "exp-202",
    siteId: "site-2",
    accountId: "acc-1", // Al-Madina Cement
    date: "2026-07-08",
    category: "Cement",
    particulars: "High Strength Sulfate Resistant Cement (SRC) for basement retaining wall",
    amount: 890000,
    paymentMode: "credit",
    billNo: "AMD-8012",
    vehicleNo: "TK-789",
    quantity: "600",
    unit: "Bags @ 1,483",
    document: { name: "SRC_Test_Slip.pdf", size: "220 KB", type: "pdf" },
    remarks: "Sulfate resistant quality verified."
  },
  {
    id: "exp-203",
    siteId: "site-2",
    accountId: "acc-1", // Al-Madina Steel
    date: "2026-07-25",
    category: "Steel",
    particulars: "Grade 60 Steel Reinforcement for retaining wall foundation raft",
    amount: 1450000,
    paymentMode: "credit",
    billNo: "AMD-STL-104",
    vehicleNo: "TR-102",
    quantity: "5.5",
    unit: "Tons",
    document: null,
    remarks: "Direct plant delivery."
  },
  {
    id: "exp-204",
    siteId: "site-2",
    accountId: "acc-4",
    date: "2026-08-10",
    category: "Labour",
    particulars: "Labour contract for stone masonry retaining wall along nullah",
    amount: 520000,
    paymentMode: "credit",
    billNo: "ASL-PV-01",
    vehicleNo: "",
    quantity: "6,500",
    unit: "CFT stone work",
    document: null,
    remarks: "Completed to grade level."
  },

  // ================= SITE 3: River Road Farmhouse Block A =================
  {
    id: "exp-301",
    siteId: "site-3",
    accountId: "acc-8", // Chaudhry Liaquat Ali
    date: "2026-07-16",
    category: "Legal / Land",
    particulars: "Land purchase registry, token/bayana installment for Khasra 412/18",
    amount: 12000000,
    paymentMode: "credit",
    billNo: "LND-REG-01",
    vehicleNo: "",
    quantity: "120",
    unit: "Kanals Land",
    document: { name: "Bayana_Deed_Khasra412.pdf", size: "1.8 MB", type: "pdf" },
    remarks: "Registered with Sub-Registrar. Token deed signed."
  },
  {
    id: "exp-302",
    siteId: "site-3",
    accountId: "acc-3",
    date: "2026-08-01",
    category: "Machinery",
    particulars: "Bulldozer & heavy excavator track-making & perimeter trenching",
    amount: 680000,
    paymentMode: "credit",
    billNo: "KHN-M-140",
    vehicleNo: "BD-D6R",
    quantity: "150",
    unit: "Hours @ 4,533",
    document: null,
    remarks: "Perimeter clearing completed."
  }
];

export const SEED_PAYMENTS = [
  // Payments to Al-Madina Cement (acc-1)
  {
    id: "pay-1",
    accountId: "acc-1",
    siteId: "site-1", // Gulberg Greens
    category: "Cement",
    date: "2026-09-12",
    amount: 200000,
    paymentMethod: "bank",
    referenceNo: "ONLINE-TRF-44910 (Meezan Bank)",
    expenseId: "exp-101",
    remarks: "Payment towards cement supply for Gulberg Greens."
  },
  {
    id: "pay-2",
    accountId: "acc-1",
    siteId: "site-1",
    category: "Steel",
    date: "2026-08-20",
    amount: 700000,
    paymentMethod: "bank",
    referenceNo: "CHQ-882101 (HBL)",
    expenseId: "exp-105",
    remarks: "Payment towards structural steel shipment for Gulberg Greens."
  },
  {
    id: "pay-3",
    accountId: "acc-1",
    siteId: "site-2", // Pine Valley
    category: "Cement",
    date: "2026-07-30",
    amount: 300000,
    paymentMethod: "bank",
    referenceNo: "CHQ-882190 (Bank Alfalah)",
    expenseId: "exp-202",
    remarks: "Payment towards SRC cement for Pine Valley."
  },

  // Payment to Khan Cement Supplies (acc-10)
  {
    id: "pay-4",
    accountId: "acc-10",
    siteId: "site-1",
    category: "Cement",
    date: "2026-09-18",
    amount: 300000,
    paymentMethod: "cash",
    referenceNo: "CASH-VCHR-114",
    expenseId: "exp-102",
    remarks: "Settlement for Falcon cement delivery."
  },

  // Payments to Bismillah Aggregate (acc-2)
  {
    id: "pay-5",
    accountId: "acc-2",
    siteId: null, // General supplier payment
    category: "Sand & Aggregate",
    date: "2026-08-25",
    amount: 400000,
    paymentMethod: "bank",
    referenceNo: "ONLINE-TRF-8812",
    expenseId: null,
    remarks: "General quarry delivery ledger payment."
  },

  // Payments to Khan Excavators (acc-3)
  {
    id: "pay-6",
    accountId: "acc-3",
    siteId: null, // General machinery fleet payment
    category: "Machinery",
    date: "2026-07-02",
    amount: 400000,
    paymentMethod: "bank",
    referenceNo: "CHQ-552109",
    expenseId: null,
    remarks: "General heavy machinery fleet account settlement."
  },
  {
    id: "pay-7",
    accountId: "acc-3",
    siteId: "site-2",
    category: "Machinery",
    date: "2026-07-28",
    amount: 500000,
    paymentMethod: "bank",
    referenceNo: "ONLINE-TRF-9901",
    expenseId: "exp-201",
    remarks: "Pine Valley basement digging payment."
  },

  // Payments to Ustad Aslam (acc-4)
  {
    id: "pay-8",
    accountId: "acc-4",
    siteId: "site-1",
    category: "Labour",
    date: "2026-07-15",
    amount: 815000,
    paymentMethod: "cash",
    referenceNo: "CASH-RCP-331",
    expenseId: "exp-108",
    remarks: "Labour contract and muster roll wages settlement for Gulberg Greens."
  },
  {
    id: "pay-9",
    accountId: "acc-4",
    siteId: "site-2",
    category: "Labour",
    date: "2026-08-15",
    amount: 300000,
    paymentMethod: "cash",
    referenceNo: "CASH-RCP-412",
    expenseId: "exp-204",
    remarks: "Retaining wall masonry payment."
  },

  // Payment to Malik Dumper (acc-5)
  {
    id: "pay-10",
    accountId: "acc-5",
    siteId: "site-1",
    category: "Transport",
    date: "2026-07-05",
    amount: 257000,
    paymentMethod: "cash",
    referenceNo: "CASH-VCHR-55",
    expenseId: "exp-114",
    remarks: "Dumper freight payment for Gulberg Greens."
  },

  // Payment to Chaudhry Liaquat Ali (acc-8)
  {
    id: "pay-11",
    accountId: "acc-8",
    siteId: "site-3",
    category: "Legal / Land",
    date: "2026-07-20",
    amount: 8000000,
    paymentMethod: "bank",
    referenceNo: "PAY-ORDER-99120 (Allied Bank)",
    expenseId: "exp-301",
    remarks: "Pay order issued against land registry installment."
  }
];

// ================= SITE DOCUMENTS REPOSITORY =================
// General documents belonging to the construction site (independent of expenses)
export const SEED_SITE_DOCUMENTS = [
  // Site 1: Gulberg Greens — Sector B
  {
    id: "sdoc-101",
    siteId: "site-1",
    title: "Fard Malkiat & Revenue Record",
    category: "Ownership papers",
    fileName: "Fard_Malkiat_Khasra_902.pdf",
    docType: "pdf",
    fileSize: "2.4 MB",
    referenceNo: "REV-REG-2026/89",
    dateAdded: "2026-05-12",
    notes: "Original certified registry from Sub-Registrar & Patwari office."
  },
  {
    id: "sdoc-102",
    siteId: "site-1",
    title: "Aks Shajra & Cadastral Demarcation Map",
    category: "Land documents",
    fileName: "Aks_Shajra_Gulberg_SecB.jpg",
    docType: "image",
    fileSize: "3.8 MB",
    referenceNo: "LND-MAP-004",
    dateAdded: "2026-05-18",
    notes: "Revenue map demarcating Sector B perimeter and nullah boundary."
  },
  {
    id: "sdoc-103",
    siteId: "site-1",
    title: "IESCO Dedicated Transformer Sanction & Demand Notice",
    category: "Electricity papers",
    fileName: "IESCO_Sanction_Demand_Notice.pdf",
    docType: "pdf",
    fileSize: "1.1 MB",
    referenceNo: "IESCO-DN-88129",
    dateAdded: "2026-06-05",
    notes: "Demand notice for 100 kVA dedicated distribution transformer."
  },
  {
    id: "sdoc-104",
    siteId: "site-1",
    title: "CDA Environmental Protection & Layout NOC",
    category: "Approvals",
    fileName: "CDA_Layout_Plan_Approval.pdf",
    docType: "pdf",
    fileSize: "3.5 MB",
    referenceNo: "CDA-PLG-NOC-441",
    dateAdded: "2026-06-15",
    notes: "Approved master subdivision plan and environmental NOC."
  },
  {
    id: "sdoc-105",
    siteId: "site-1",
    title: "Joint Venture Infrastructure Agreement",
    category: "Agreements",
    fileName: "JV_Infrastructure_Agreement.pdf",
    docType: "pdf",
    fileSize: "1.8 MB",
    referenceNo: "AGR-JV-2026/02",
    dateAdded: "2026-05-20",
    notes: "Registered development deed with land consortium partners."
  },

  // Site 2: Pine Valley Commercial Enclave
  {
    id: "sdoc-201",
    siteId: "site-2",
    title: "Commercial Building Plan Sanction",
    category: "Approvals",
    fileName: "TMA_Commercial_Sanction_PVC.pdf",
    docType: "pdf",
    fileSize: "2.8 MB",
    referenceNo: "TMA-2026-90",
    dateAdded: "2026-06-10",
    notes: "Approved basement + G+4 structural plans."
  },
  {
    id: "sdoc-202",
    siteId: "site-2",
    title: "WAPDA / IESCO Temporary 3-Phase Meter",
    category: "Electricity papers",
    fileName: "Temporary_Connection_Sanction.pdf",
    docType: "pdf",
    fileSize: "680 KB",
    referenceNo: "IESCO-TMP-112",
    dateAdded: "2026-06-12",
    notes: "Commercial temporary 3-phase connection at site gate."
  },

  // Site 3: River Road Farmhouses
  {
    id: "sdoc-301",
    siteId: "site-3",
    title: "Bayana Deed & Power of Attorney",
    category: "Ownership papers",
    fileName: "Bayana_Deed_Khasra412_Signed.pdf",
    docType: "pdf",
    fileSize: "4.6 MB",
    referenceNo: "REG-DEED-412",
    dateAdded: "2026-07-16",
    notes: "Registered token bayana deed with Chaudhry Liaquat Ali."
  }
];
