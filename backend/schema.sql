-- Azure SQL (T-SQL) Schema for Civic Issue Reporting Platform

IF OBJECT_ID('dbo.Departments', 'U') IS NULL
CREATE TABLE dbo.Departments (
    dept_id INT IDENTITY(1,1) PRIMARY KEY,
    name NVARCHAR(120) NOT NULL UNIQUE,
    contact_email NVARCHAR(255) NOT NULL,
    is_active BIT NOT NULL DEFAULT 1
);

IF OBJECT_ID('dbo.Users', 'U') IS NULL
CREATE TABLE dbo.Users (
    user_id INT IDENTITY(1,1) PRIMARY KEY,
    email NVARCHAR(255) NOT NULL UNIQUE,
    name NVARCHAR(120) NOT NULL DEFAULT '',
    role NVARCHAR(32) NOT NULL,
    dept_id INT NULL FOREIGN KEY REFERENCES dbo.Departments(dept_id),
    can_add_staff BIT NOT NULL DEFAULT 0,
    is_active BIT NOT NULL DEFAULT 1,
    created_at NVARCHAR(40) NOT NULL
);

IF OBJECT_ID('dbo.Categories', 'U') IS NULL
CREATE TABLE dbo.Categories (
    category_id INT IDENTITY(1,1) PRIMARY KEY,
    name NVARCHAR(120) NOT NULL UNIQUE,
    dept_id INT NULL FOREIGN KEY REFERENCES dbo.Departments(dept_id)
);

IF OBJECT_ID('dbo.Tickets', 'U') IS NULL
CREATE TABLE dbo.Tickets (
    ticket_id INT IDENTITY(1,1) PRIMARY KEY,
    citizen_id INT NOT NULL FOREIGN KEY REFERENCES dbo.Users(user_id),
    category_id INT NOT NULL FOREIGN KEY REFERENCES dbo.Categories(category_id),
    category_other_text NVARCHAR(255) NULL,
    current_dept_id INT NULL FOREIGN KEY REFERENCES dbo.Departments(dept_id),
    title NVARCHAR(200) NOT NULL,
    description NVARCHAR(MAX) NOT NULL,
    measurement_value FLOAT NULL,
    measurement_unit NVARCHAR(20) NULL,
    latitude FLOAT NULL,
    longitude FLOAT NULL,
    address_text NVARCHAR(300) NULL,
    landmark NVARCHAR(200) NULL,
    photo_blob_name NVARCHAR(255) NULL,
    resolution_photo_blob_name NVARCHAR(255) NULL,
    status NVARCHAR(32) NOT NULL,
    parent_ticket_id INT NULL FOREIGN KEY REFERENCES dbo.Tickets(ticket_id),
    report_count INT NOT NULL DEFAULT 1,
    resolved_at NVARCHAR(40) NULL,
    created_at NVARCHAR(40) NOT NULL,
    updated_at NVARCHAR(40) NOT NULL
);

IF OBJECT_ID('dbo.StatusHistory', 'U') IS NULL
CREATE TABLE dbo.StatusHistory (
    history_id INT IDENTITY(1,1) PRIMARY KEY,
    ticket_id INT NOT NULL FOREIGN KEY REFERENCES dbo.Tickets(ticket_id),
    old_status NVARCHAR(32) NULL,
    new_status NVARCHAR(32) NOT NULL,
    changed_by INT NULL FOREIGN KEY REFERENCES dbo.Users(user_id),
    note NVARCHAR(500) NULL,
    visibility NVARCHAR(20) NOT NULL DEFAULT 'public',
    changed_at NVARCHAR(40) NOT NULL
);

IF OBJECT_ID('dbo.Handoffs', 'U') IS NULL
CREATE TABLE dbo.Handoffs (
    handoff_id INT IDENTITY(1,1) PRIMARY KEY,
    ticket_id INT NOT NULL FOREIGN KEY REFERENCES dbo.Tickets(ticket_id),
    from_dept_id INT NULL FOREIGN KEY REFERENCES dbo.Departments(dept_id),
    to_dept_id INT NOT NULL FOREIGN KEY REFERENCES dbo.Departments(dept_id),
    note NVARCHAR(500) NOT NULL,
    by_user INT NOT NULL FOREIGN KEY REFERENCES dbo.Users(user_id),
    created_at NVARCHAR(40) NOT NULL
);

IF OBJECT_ID('dbo.OtpCodes', 'U') IS NULL
CREATE TABLE dbo.OtpCodes (
    otp_id INT IDENTITY(1,1) PRIMARY KEY,
    email NVARCHAR(255) NOT NULL,
    code_hash NVARCHAR(128) NOT NULL,
    expires_at NVARCHAR(40) NOT NULL,
    attempts INT NOT NULL DEFAULT 0,
    used BIT NOT NULL DEFAULT 0
);

CREATE INDEX IX_Tickets_Status ON dbo.Tickets(status);
CREATE INDEX IX_Tickets_Dept ON dbo.Tickets(current_dept_id);
CREATE INDEX IX_Tickets_Parent ON dbo.Tickets(parent_ticket_id);
CREATE INDEX IX_OtpCodes_Email ON dbo.OtpCodes(email);
