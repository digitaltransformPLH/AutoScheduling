export type EmployeeListItemDto = {
  id: number
  fullName: string
  employeeNumber: number
  plantCode: string
  plantName?: string | null
  position: string
  employmentType: string
  laborGroup: string
  status: string
  createdAt: string
  updatedAt: string
  /** Kỹ năng (Proficiency Chart) mức 1-3; null = chưa đánh giá */
  teaCoffee?: number | null
  topping?: number | null
  bread?: number | null
  cashier?: number | null
  lobby?: number | null
  presenter?: number | null
  /** Ngày được đánh giá kỹ năng (yyyy-MM-dd) */
  skillAssessedOn?: string | null
}

export type EmployeeDetailDto = EmployeeListItemDto

export type UpsertEmployeeRequest = {
  fullName: string
  employeeNumber: number
  plantCode: string
  position: string
  employmentType: string
  laborGroup: string
  status: string
}

export type EmployeeLookupsDto = {
  positions: string[]
  employmentTypes: string[]
  laborGroups: string[]
  statuses: string[]
}

export type PagedEmployees = {
  items: EmployeeListItemDto[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

export type EmployeeImportRowErrorDto = {
  row: number
  message: string
}

export type EmployeeImportResultDto = {
  created: number
  updated: number
  failed: number
  /** số nhân viên đổi kỹ năng (6 quầy + ngày đánh giá) */
  skillsUpdated?: number
  errors: EmployeeImportRowErrorDto[]
}

export type EmployeeSecondmentListItemDto = {
  id: number
  employeeId: number
  employeeNumber: number
  fullName: string
  homePlantCode: string
  homePlantName?: string | null
  receivingStoreCode: string
  receivingStoreName?: string | null
  startDate: string
  endDate: string
  /** Active / Pending (chờ store nhận duyệt) / Rejected / Cancelled */
  status: string
  createdAt: string
  updatedAt: string
  updatedBy: string
  /** last approval step: request / approve / reject / auto */
  decisionAction?: string | null
  decisionBy?: string | null
  decisionAt?: string | null
  decisionNote?: string | null
}

export type PagedEmployeeSecondments = {
  items: EmployeeSecondmentListItemDto[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

export type CreateEmployeeSecondmentRequest = {
  startDate: string
  endDate: string
  receivingStoreCode: string
}

export type UpdateEmployeeSecondmentRequest = CreateEmployeeSecondmentRequest