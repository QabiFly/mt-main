import {
  Student,
  AttendanceRecord,
  FeeRecord,
  Notice,
  Doubt,
  Teacher,
  AuditLog,
  UserSession,
  FeeStatus,
  AttendanceStatus,
} from '../types/index.js';

const API_BASE = '/api';

const STORAGE_KEYS = {
  students: 'manasthali_students_cache_v1',
  attendance: 'manasthali_attendance_cache_v1',
  fees: 'manasthali_fees_cache_v1',
  notices: 'manasthali_notices_cache_v1',
  doubts: 'manasthali_doubts_cache_v1',
};

function readLocalCollection<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalCollection<T>(key: string, items: T[]) {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // ignore storage limits or disabled localStorage
  }
}

function getAuthHeaders(): HeadersInit {
  const sessionRaw = localStorage.getItem('tuition_user_session');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (sessionRaw) {
    headers['x-user-session'] = encodeURIComponent(sessionRaw);
  }
  return headers;
}

export const api = {
  // Diagnostics
  async checkHealth(): Promise<{
    status: string;
    database: { connected: boolean; message?: string; urlPresent: boolean };
    cloudinary: { configured: boolean; cloudName?: string; apiKeyPresent: boolean; apiSecretPresent: boolean };
  }> {
    const res = await fetch(`${API_BASE}/health`);
    if (!res.ok) {
      throw new Error(`Server returned HTTP ${res.status}`);
    }
    return res.json();
  },

  // Auth
  async login(payload: {
    role: string;
    username?: string;
    password?: string;
    rollNumber?: number;
    dob?: string;
  }): Promise<{ session: UserSession }> {
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Invalid credentials or database connection failed.' }));
      throw new Error(err.error || 'Authentication failed. Please verify credentials.');
    }

    const data = await res.json();
    if (data.session) {
      localStorage.setItem('tuition_user_session', JSON.stringify(data.session));
      return data;
    }
    throw new Error('Authentication response invalid.');
  },

  async getMe(): Promise<{ session: UserSession }> {
    const res = await fetch(`${API_BASE}/auth/me`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      throw new Error('Not authenticated');
    }
    return res.json();
  },

  async logout(): Promise<void> {
    try {
      await fetch(`${API_BASE}/auth/logout`, { method: 'POST', headers: getAuthHeaders() });
    } catch (e) {}
    localStorage.removeItem('tuition_user_session');
  },

  // Students (Direct PostgreSQL query)
  async getStudents(params?: {
    search?: string;
    className?: string;
    feeStatus?: string;
    sortBy?: string;
    page?: number;
    limit?: number;
  }): Promise<{
    students: Student[];
    total: number;
    totalPages?: number;
    allClasses?: string[];
  }> {
    const query = new URLSearchParams();
    if (params?.search) query.set('search', params.search);
    if (params?.className) query.set('className', params.className);
    if (params?.feeStatus) query.set('feeStatus', params.feeStatus);
    if (params?.sortBy) query.set('sortBy', params.sortBy);
    if (params?.page) query.set('page', params.page.toString());
    if (params?.limit) query.set('limit', params.limit.toString());

    try {
      const res = await fetch(`${API_BASE}/students?${query.toString()}`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        throw new Error('Failed to fetch students from PostgreSQL');
      }
      const data = await res.json();
      const students = Array.isArray(data?.students) ? data.students : [];
      writeLocalCollection(STORAGE_KEYS.students, students);
      return data;
    } catch {
      const students = readLocalCollection<Student>(STORAGE_KEYS.students);
      return { students, total: students.length, totalPages: 1, allClasses: [...new Set(students.map((s) => s.className))] };
    }
  },

  async getStudent(id: string): Promise<{ student: Student }> {
    const res = await fetch(`${API_BASE}/students/${id}`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Student not found in database' }));
      throw new Error(err.error || 'Student not found');
    }
    return res.json();
  },

  async getNextRollNumber(): Promise<number> {
    const res = await fetch(`${API_BASE}/students/next-roll`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Failed to fetch next roll number.' }));
      throw new Error(err.error || 'Failed to fetch next roll number.');
    }
    const data = await res.json();
    return Number(data.nextRollNumber || 1);
  },

  async createStudent(studentData: any): Promise<{ student: Student }> {
    try {
      const res = await fetch(`${API_BASE}/students`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(studentData),
      });
      if (!res.ok) {
        throw new Error('Failed to enroll student in database');
      }
      const data = await res.json();
      const students = [data.student, ...readLocalCollection<Student>(STORAGE_KEYS.students)].filter(Boolean);
      writeLocalCollection(STORAGE_KEYS.students, students);
      return data;
    } catch {
      const student: Student = {
        id: `local-student-${Date.now()}`,
        rollNumber: Number(studentData.rollNumber ?? 0),
        fullName: studentData.fullName,
        mobileNumber: studentData.mobileNumber,
        email: studentData.email,
        photoUrl: studentData.photoUrl,
        address: studentData.address,
        className: studentData.className,
        dob: studentData.dob,
        dateOfJoining: studentData.dateOfJoining || new Date().toISOString().split('T')[0],
        feePaidStatus: studentData.feePaidStatus || 'unpaid',
        feeDueAmount: Number(studentData.feeDueAmount || 0),
        feePaidAmount: Number(studentData.feePaidAmount || 0),
        feeLastPaidDate: studentData.feeLastPaidDate,
        paymentMode: studentData.paymentMode,
        notes: studentData.notes,
        active: true,
        createdByTeacherId: 'local-user',
        createdByName: 'Local Admin',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const students = [student, ...readLocalCollection<Student>(STORAGE_KEYS.students)].filter(Boolean);
      writeLocalCollection(STORAGE_KEYS.students, students);
      return { student };
    }
  },

  async updateStudent(id: string, updates: Partial<Student>): Promise<{ student: Student }> {
    const res = await fetch(`${API_BASE}/students/${id}`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify(updates),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Failed to update student in database' }));
      throw new Error(err.error || 'Failed to update student.');
    }
    return res.json();
  },

  async deleteStudent(id: string): Promise<boolean> {
    const res = await fetch(`${API_BASE}/students/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Failed to delete student from database' }));
      throw new Error(err.error || 'Failed to delete student.');
    }
    return true;
  },

  // Attendance (Direct PostgreSQL)
  async getAttendance(date: string, className?: string): Promise<{ attendance: AttendanceRecord[]; date: string }> {
    const query = new URLSearchParams({ date });
    if (className && className !== 'All') query.set('className', className);

    try {
      const res = await fetch(`${API_BASE}/attendance?${query.toString()}`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        throw new Error('Failed to fetch attendance from database.');
      }
      const data = await res.json();
      const attendance = Array.isArray(data?.attendance) ? data.attendance : [];
      writeLocalCollection(STORAGE_KEYS.attendance, attendance);
      return data;
    } catch {
      const attendance = readLocalCollection<AttendanceRecord>(STORAGE_KEYS.attendance);
      return { attendance, date };
    }
  },

  async getAttendanceRecords(params?: { date?: string; className?: string; studentId?: string }): Promise<{ records: AttendanceRecord[] }> {
    const query = new URLSearchParams();
    if (params?.date) query.set('date', params.date);
    if (params?.className && params.className !== 'All') query.set('className', params.className);
    if (params?.studentId) query.set('studentId', params.studentId);

    const res = await fetch(`${API_BASE}/attendance?${query.toString()}`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) return { records: [] };
    const data = await res.json();
    return { records: data.attendance || [] };
  },

  async getStudentAttendance(studentId: string): Promise<{ history: AttendanceRecord[] }> {
    const res = await fetch(`${API_BASE}/attendance?studentId=${encodeURIComponent(studentId)}`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) return { history: [] };
    const data = await res.json();
    return { history: data.attendance || [] };
  },

  async markAttendanceBatch(
    records: Array<{
      studentId: string;
      studentRoll: number;
      studentName: string;
      className: string;
      date: string;
      status: 'present' | 'absent' | 'late';
      remarks?: string;
    }>
  ) {
    const res = await fetch(`${API_BASE}/attendance/batch`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ records }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Failed to record attendance in database' }));
      throw new Error(err.error || 'Server error recording attendance.');
    }
    return res.json();
  },

  async saveAttendanceBatch(records: Array<{ studentId: string; studentRoll?: number; studentName?: string; className?: string; status: 'present' | 'absent' | 'late'; date: string }>) {
    const res = await fetch(`${API_BASE}/attendance/batch`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ records }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Failed to record attendance' }));
      throw new Error(err.error || 'Attendance save error');
    }
    return res.json();
  },

  // Fees (Direct PostgreSQL)
  async getFeeRecords(params?: { studentId?: string; studentRoll?: number; className?: string; status?: string }): Promise<{ records: FeeRecord[] }> {
    const query = new URLSearchParams();
    if (params?.studentId) query.set('studentId', params.studentId);
    if (params?.studentRoll) query.set('studentRoll', params.studentRoll.toString());
    if (params?.className && params.className !== 'All') query.set('className', params.className);
    if (params?.status && params.status !== 'all') query.set('status', params.status);

    try {
      const res = await fetch(`${API_BASE}/fees/records?${query.toString()}`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        throw new Error('Failed to load fee transactions from database.');
      }
      const data = await res.json();
      const records = Array.isArray(data?.records) ? data.records : [];
      writeLocalCollection(STORAGE_KEYS.fees, records);
      return { records };
    } catch {
      return { records: readLocalCollection<FeeRecord>(STORAGE_KEYS.fees) };
    }
  },

  async createFeeRecord(recordData: {
    studentId: string;
    studentRoll: number;
    studentName: string;
    className: string;
    amount: number;
    dueAmount?: number;
    status: 'paid' | 'unpaid' | 'partial';
    paymentMode: 'cash' | 'online' | 'cheque' | 'upi';
    transactionDate: string;
    remarks?: string;
  }): Promise<{ record: FeeRecord }> {
    try {
      const res = await fetch(`${API_BASE}/fees/record`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(recordData),
      });
      if (!res.ok) {
        throw new Error('Failed to save fee record to PostgreSQL');
      }
      const data = await res.json();
      const records = [data.record, ...readLocalCollection<FeeRecord>(STORAGE_KEYS.fees)].filter(Boolean);
      writeLocalCollection(STORAGE_KEYS.fees, records);
      return data;
    } catch {
      const record: FeeRecord = {
        id: `local-fee-${Date.now()}`,
        studentId: recordData.studentId,
        studentRoll: recordData.studentRoll,
        studentName: recordData.studentName,
        className: recordData.className,
        amount: Number(recordData.amount || 0),
        dueAmount: Number(recordData.dueAmount || 0),
        status: recordData.status,
        paymentMode: recordData.paymentMode,
        transactionDate: recordData.transactionDate,
        markedBy: 'local-user',
        markedByName: 'Local Admin',
        remarks: recordData.remarks,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const records = [record, ...readLocalCollection<FeeRecord>(STORAGE_KEYS.fees)].filter(Boolean);
      writeLocalCollection(STORAGE_KEYS.fees, records);
      return { record };
    }
  },

  // Notices (Direct PostgreSQL)
  async getNotices(className?: string): Promise<{ notices: Notice[] }> {
    const query = new URLSearchParams();
    if (className && className !== 'All') query.set('className', className);

    try {
      const res = await fetch(`${API_BASE}/notices?${query.toString()}`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        throw new Error('Failed to load notices from database.');
      }
      const data = await res.json();
      const notices = Array.isArray(data?.notices) ? data.notices : [];
      writeLocalCollection(STORAGE_KEYS.notices, notices);
      return { notices };
    } catch {
      return { notices: readLocalCollection<Notice>(STORAGE_KEYS.notices) };
    }
  },

  async createNotice(payload: {
    title: string;
    content: string;
    targetClass: string;
    priority: 'normal' | 'urgent' | 'announcement';
    attachmentUrl?: string;
  }): Promise<{ notice: Notice }> {
    try {
      const res = await fetch(`${API_BASE}/notices`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        throw new Error('Failed to publish notice');
      }
      const data = await res.json();
      const notices = [data.notice, ...readLocalCollection<Notice>(STORAGE_KEYS.notices)].filter(Boolean);
      writeLocalCollection(STORAGE_KEYS.notices, notices);
      return data;
    } catch {
      const localNotice: Notice = {
        id: `local-notice-${Date.now()}`,
        title: payload.title.trim(),
        content: payload.content.trim(),
        targetClass: payload.targetClass,
        priority: payload.priority,
        authorId: 'local-user',
        authorName: 'Local Admin',
        authorRole: 'teacher',
        attachmentUrl: payload.attachmentUrl || undefined,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        readByStudentIds: [],
      };

      const notices = [localNotice, ...readLocalCollection<Notice>(STORAGE_KEYS.notices)].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      writeLocalCollection(STORAGE_KEYS.notices, notices);
      return { notice: localNotice };
    }
  },

  async deleteNotice(id: string): Promise<boolean> {
    const res = await fetch(`${API_BASE}/notices/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      throw new Error('Failed to delete notice.');
    }
    return true;
  },

  // Doubts (Direct PostgreSQL)
  async getDoubts(params?: { studentId?: string; className?: string; status?: string }): Promise<{ doubts: Doubt[] }> {
    const query = new URLSearchParams();
    if (params?.studentId) query.set('studentId', params.studentId);
    if (params?.className && params.className !== 'All') query.set('className', params.className);
    if (params?.status && params.status !== 'all') query.set('status', params.status);

    try {
      const res = await fetch(`${API_BASE}/doubts?${query.toString()}`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        throw new Error('Failed to load doubts from database.');
      }
      const data = await res.json();
      const doubts = Array.isArray(data?.doubts) ? data.doubts : [];
      writeLocalCollection(STORAGE_KEYS.doubts, doubts);
      return { doubts };
    } catch {
      return { doubts: readLocalCollection<Doubt>(STORAGE_KEYS.doubts) };
    }
  },

  async createDoubt(payload: {
    studentId?: string;
    studentRoll?: number;
    studentName?: string;
    className?: string;
    title: string;
    subject?: string;
    description: string;
    imageUrl?: string;
  }): Promise<{ doubt: Doubt }> {
    try {
      const res = await fetch(`${API_BASE}/doubts`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        throw new Error('Failed to submit doubt');
      }
      const data = await res.json();
      const doubts = [data.doubt, ...readLocalCollection<Doubt>(STORAGE_KEYS.doubts)].filter(Boolean);
      writeLocalCollection(STORAGE_KEYS.doubts, doubts);
      return data;
    } catch {
      const doubt: Doubt = {
        id: `local-doubt-${Date.now()}`,
        studentId: payload.studentId || 'local-student',
        studentRoll: Number(payload.studentRoll || 0),
        studentName: payload.studentName || 'Local Student',
        className: payload.className || 'Class 10',
        title: payload.title,
        subject: payload.subject,
        description: payload.description,
        imageUrl: payload.imageUrl,
        status: 'pending',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        replies: [],
      };

      const doubts = [doubt, ...readLocalCollection<Doubt>(STORAGE_KEYS.doubts)].filter(Boolean);
      writeLocalCollection(STORAGE_KEYS.doubts, doubts);
      return { doubt };
    }
  },

  async replyToDoubt(doubtId: string, message: string, imageUrl?: string): Promise<{ doubt: Doubt }> {
    const res = await fetch(`${API_BASE}/doubts/${doubtId}/reply`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ message, imageUrl }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Failed to post reply' }));
      throw new Error(err.error || 'Failed to reply to doubt.');
    }
    return res.json();
  },

  async updateDoubtStatus(doubtId: string, status: 'pending' | 'answered' | 'closed'): Promise<{ doubt: Doubt }> {
    const res = await fetch(`${API_BASE}/doubts/${doubtId}/status`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ status }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Failed to update doubt status' }));
      throw new Error(err.error || 'Failed to update doubt status.');
    }
    return res.json();
  },

  async updateFeeStatus(
    studentId: string,
    updates: {
      status: 'paid' | 'unpaid';
      amount?: number;
      paymentMode?: string;
      remarks?: string;
    }
  ): Promise<{ record: FeeRecord }> {
    const res = await fetch(`${API_BASE}/fees/${studentId}/status`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify(updates),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Failed to update fee status' }));
      throw new Error(err.error || 'Failed to update fee status.');
    }
    return res.json();
  },

  async syncBatch(items: any[]): Promise<{ results: Array<{ id: string; status: 'synced' | 'failed'; error?: string }> }> {
    const res = await fetch(`${API_BASE}/sync/batch`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ items }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Failed to sync offline queue' }));
      throw new Error(err.error || 'Failed to sync offline queue.');
    }
    const data = await res.json();
    return { results: data.results || [] };
  },

  async getSystemStats(): Promise<{
    stats: Record<string, number>;
    cloudinary: { isConfigured: boolean; cloudName?: string; apiKeyPresent: boolean; apiSecretPresent: boolean };
  }> {
    const res = await fetch(`${API_BASE}/system/stats`, { headers: getAuthHeaders() });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Failed to fetch system stats' }));
      throw new Error(err.error || 'Failed to fetch system stats.');
    }
    return res.json();
  },

  async resetSystemDatabase(): Promise<{ success: boolean; message: string }> {
    const res = await fetch(`${API_BASE}/system/reset`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Failed to reset system database' }));
      throw new Error(err.error || 'Failed to reset system database.');
    }
    return res.json();
  },

  // Teachers & Faculty (Direct PostgreSQL)
  async getTeachers(): Promise<{ teachers: Teacher[] }> {
    const res = await fetch(`${API_BASE}/teachers`, { headers: getAuthHeaders() });
    if (!res.ok) {
      throw new Error('Failed to load teachers from database.');
    }
    return res.json();
  },

  async createTeacher(teacher: any): Promise<{ teacher: Teacher }> {
    const res = await fetch(`${API_BASE}/teachers`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(teacher),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Failed to create teacher' }));
      throw new Error(err.error || 'Error creating teacher account.');
    }
    return res.json();
  },

  async updateTeacher(id: string, updates: Partial<Teacher>): Promise<{ teacher: Teacher }> {
    const res = await fetch(`${API_BASE}/teachers/${id}`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify(updates),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Failed to update teacher' }));
      throw new Error(err.error || 'Error updating teacher account.');
    }
    return res.json();
  },

  async deleteTeacher(id: string): Promise<boolean> {
    const res = await fetch(`${API_BASE}/teachers/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Failed to delete teacher' }));
      throw new Error(err.error || 'Error deleting teacher account.');
    }
    return true;
  },

  // Audit Logs (Direct PostgreSQL)
  async getAuditLogs(params?: { entityType?: string; actorRole?: string; limit?: number }): Promise<{ logs: AuditLog[] }> {
    const query = new URLSearchParams();
    if (params?.entityType) query.set('entityType', params.entityType);
    if (params?.actorRole) query.set('actorRole', params.actorRole);
    if (params?.limit) query.set('limit', params.limit.toString());

    const res = await fetch(`${API_BASE}/audit-logs?${query.toString()}`, { headers: getAuthHeaders() });
    if (!res.ok) return { logs: [] };
    return res.json();
  },

  // Image Upload (Direct Cloudinary upload via backend with strict env requirement)
  async uploadImage(base64Image: string, folder: string = 'manasthali_tuition'): Promise<string> {
    const res = await fetch(`${API_BASE}/upload`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ image: base64Image, folder }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Cloudinary upload failed' }));
      throw new Error(err.error || 'Cloudinary upload failed. Check Cloudinary environment variables.');
    }
    const data = await res.json();
    return data.url;
  },
};
