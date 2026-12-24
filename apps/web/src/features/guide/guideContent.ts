// Content of page "Hướng dẫn sử dụng", from HuongDan_SM_AutoScheduling_format.pptx (23/12/2026) and updated for the app.
// Vietnamese only (screenshots too). images = files of ./img without extension; n = number (or icon) drawn on the screenshot.
export type GuideStep = { n?: string; title: string; text?: string }
export type GuideSection = { id: string; title: string; link?: string; images?: string[]; steps: GuideStep[]; tips?: { warn?: boolean; text: string }[] }
export type GuidePart = { id: string; title: string; intro: string; sections: GuideSection[] }

/** Width / height of each picture: space is kept before it loads, so the table of contents jumps to the right place. */
export const IMAGE_RATIO: Record<string, number> = {
  '01-login': 1.6000,
  '02-menu': 1.6000,
  '03-roster-top': 5.9925,
  '04-roster-cards': 5.1948,
  '05-roster-board': 1.2559,
  '06-roster-hourly': 1.6145,
  '07-employee-drawer': 1.6000,
  '08-forecast-events': 1.6000,
  '10-edit-click-cell': 1.8824,
  '12-edit-draftbar': 1.8223,
  '14-update-preview': 1.9184,
  '15-report-1': 1.6000,
  '15-report-2': 1.6000,
  '15-report-3': 1.6000,
  '16-approvals': 1.6000,
  '17-employees': 1.6000,
  '18-employees-row': 1.7285,
  '19-employees-add': 0.7927,
  '19b-skill-edit': 0.8195,
  '20-secondment': 1.6000,
  '21-secondment-add': 1.2440,
  '22-activity': 1.6000,
  '23-activity-add': 1.1618,
  '24-availability': 1.6000,
  '25-availability-add': 0.9091,
  '27-store-config': 1.6000,
  '30-day-detail': 1.6667,
  '31-day-edit': 1.6667,
  '32-day-draft': 1.5137,
  'r1-modal-reason': 0.9980,
  'r2': 1.0376,
  'r3-confirm-reason': 1.1668,
}

export const GUIDE: GuidePart[] = [
  {
    "id": "tong-quan",
    "title": "Tổng quan",
    "intro": "Mỗi tuần: kiểm tra nhân viên, nhập lịch bận, tạo lịch, sửa ca, AM duyệt, tải lịch làm việc để chấm công.",
    "sections": [
      {
        "id": "viec-hang-tuan",
        "title": "Việc của cửa hàng trưởng (SM) trên hệ thống",
        "steps": [
          {
            "n": "1",
            "title": "Nhân viên",
            "text": "Nhân viên mới, nghỉ việc → Inactive, điều chuyển."
          },
          {
            "n": "2",
            "title": "Lịch bận",
            "text": "Nhập giờ bận và nghỉ phép (AL) của tuần sau trước thứ Năm."
          },
          {
            "n": "3",
            "title": "Tạo lịch",
            "text": "Thứ Sáu: chọn store và tuần sau, bấm \"Tạo lịch\"."
          },
          {
            "n": "4",
            "title": "Kiểm tra",
            "text": "Xem CPCH, giờ thiếu người, cảnh báo kỹ năng."
          },
          {
            "n": "5",
            "title": "Chỉnh sửa",
            "text": "Dữ liệu sai → sửa dữ liệu rồi tạo lại; chỉnh nhỏ → sửa ca."
          },
          {
            "n": "6",
            "title": "AM duyệt",
            "text": "AM / OM duyệt lịch, hoặc trả lại kèm lý do."
          },
          {
            "n": "7",
            "title": "Chấm công",
            "text": "Sau khi AM duyệt, bấm \"Download lịch làm việc\", rồi upload lên ROP."
          },
          {
            "n": "8",
            "title": "Xem báo cáo",
            "text": "Menu Báo cáo. AM / OM có thêm Báo cáo khu vực."
          }
        ],
        "tips": [
          {
            "text": "Mỗi tháng, trước ngày 15: cập nhật mức kỹ năng 6 quầy của nhân viên."
          }
        ]
      },
      {
        "id": "tu-can-biet",
        "title": "Tám từ bạn sẽ gặp trên trang",
        "steps": [
          {
            "title": "TC",
            "text": "Số bill (lượt khách). TC dự báo do hệ thống tính cho từng 30 phút."
          },
          {
            "title": "Số ly (Cup)",
            "text": "Số ly nước dự kiến = TC × số ly trung bình mỗi bill."
          },
          {
            "title": "Giờ công",
            "text": "Tổng giờ làm của nhân viên trong lịch, gồm cả Training. Giờ của NSO không tính cho cửa hàng, xem ở card Giờ công NSO."
          },
          {
            "title": "CPCH",
            "text": "Số ly ÷ giờ công. Mục tiêu 8–10. Thấp hơn 8 = dư người, cao hơn 10 = thiếu người."
          },
          {
            "title": "COL %",
            "text": "Chi phí nhân sự ÷ doanh thu (chưa VAT)."
          },
          {
            "title": "MOD",
            "text": "Quản lý ca. Mọi giờ mở cửa đều phải có 1 MOD."
          },
          {
            "title": "FT / PT / Training / NSO",
            "text": "FT: toàn thời gian. PT: bán thời gian. Training: nhân viên mới của cửa hàng, xếp ca và tính giờ công như bình thường. NSO: nhân viên của cửa hàng sắp mở, giờ công không tính cho cửa hàng này."
          },
          {
            "title": "OFF tuần / OFF bận",
            "text": "OFF tuần: ngày nghỉ trong tuần của FT và quản lý. OFF bận: nhân viên đã báo bận."
          }
        ]
      }
    ]
  },
  {
    "id": "lam-quen",
    "title": "1. Đăng nhập và làm quen",
    "intro": "Đăng nhập, đổi mật khẩu và biết mỗi trang dùng để làm gì.",
    "sections": [
      {
        "id": "dang-nhap",
        "title": "Đăng nhập bằng tài khoản và mật khẩu do Digital team cấp",
        "images": [
          "01-login"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Email",
            "text": "Tài khoản bạn được cấp"
          },
          {
            "n": "2",
            "title": "Mật khẩu",
            "text": "Lần đầu dùng mật khẩu AM / OPS gửi. Đổi ngay sau khi vào."
          },
          {
            "n": "3",
            "title": "Bấm \"Đăng nhập\"",
            "text": "Trang Lịch làm việc mở ra."
          },
          {
            "n": "4",
            "title": "Ngôn ngữ",
            "text": "Bấm VI hoặc EN để đổi tiếng Việt / tiếng Anh."
          }
        ],
        "tips": [
          {
            "warn": true,
            "text": "Tài khoản mật khẩu này chưa link với email công ty"
          }
        ]
      },
      {
        "id": "menu",
        "title": "Menu bên trái: mỗi trang một việc",
        "images": [
          "02-menu"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Lịch làm việc",
            "text": "Tạo lịch, xem và sửa ca, tải File chấm công."
          },
          {
            "n": "2",
            "title": "Báo cáo",
            "text": "Giờ công, COL %, dự báo so với thực tế."
          },
          {
            "n": "3",
            "title": "Phê duyệt",
            "text": "Xem lịch đã được AM duyệt chưa, nhận nhân viên store khác qua hỗ trợ."
          },
          {
            "n": "4",
            "title": "Nhân viên",
            "text": "Danh sách, kỹ năng, đi hỗ trợ, hoạt động."
          },
          {
            "n": "5",
            "title": "Lịch bận nhân viên",
            "text": "Giờ bận, nghỉ phép theo tuần."
          },
          {
            "n": "6",
            "title": "Cấu hình cửa hàng",
            "text": "Giờ mở cửa, số người mở / đóng. AM cấu hình, SM chỉ xem."
          },
          {
            "n": "7",
            "title": "Đổi mật khẩu",
            "text": "Ít nhất 8 ký tự, có chữ và số."
          },
          {
            "n": "8",
            "title": "VI | EN",
            "text": "Đổi ngôn ngữ."
          }
        ]
      }
    ]
  },
  {
    "id": "du-lieu",
    "title": "2. Chuẩn bị dữ liệu",
    "intro": "Lịch chỉ đúng khi danh sách nhân viên, kỹ năng và lịch bận đúng. Làm phần này từ thứ Hai đến thứ Tư.",
    "sections": [
      {
        "id": "nhan-vien",
        "title": "Trang Nhân viên: kiểm tra đủ người, đúng vị trí, đúng trạng thái",
        "link": "/employees",
        "images": [
          "17-employees"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Danh sách nhân viên",
            "text": "Mọi nhân viên của store, kèm vị trí, hợp đồng, trạng thái."
          },
          {
            "n": "2",
            "title": "Xuất Excel",
            "text": "Tải file nhân viên + kỹ năng. Đây cũng là file mẫu để nhập."
          },
          {
            "n": "3",
            "title": "Nhập Excel",
            "text": "Sửa file vừa tải rồi nhập lại để cập nhật nhiều người một lần."
          },
          {
            "n": "4",
            "title": "Thêm nhân viên",
            "text": "Thêm 1 người mới."
          },
          {
            "n": "5",
            "title": "Một dòng nhân viên",
            "text": "Các nút ở cuối dòng: xem slide sau."
          }
        ],
        "tips": [
          {
            "text": "Cách nhanh nhất: Xuất Excel → sửa trong Excel → Nhập Excel. Ô kỹ năng để trống = chưa đánh giá."
          }
        ]
      },
      {
        "id": "dong-nhan-vien",
        "title": "Nhân viên không còn làm: bấm nút Inactive ở cuối dòng",
        "link": "/employees",
        "images": [
          "18-employees-row"
        ],
        "steps": [
          {
            "n": "✎",
            "title": "Sửa",
            "text": "Đổi vị trí, hợp đồng FT / PT, nhóm (Regular / Training / NSO), trạng thái."
          },
          {
            "n": "☆",
            "title": "Kỹ năng",
            "text": "Chấm mức 1–3 cho 6 quầy."
          },
          {
            "n": "⇋",
            "title": "Đi hỗ trợ",
            "text": "Cho nhân viên sang store khác vài ngày."
          },
          {
            "n": "⊖",
            "title": "Inactive (nút hình người có dấu trừ)",
            "text": "Bấm, rồi bấm \"Chuyển\" để xác nhận. Mở lại: Sửa → Status = Active."
          }
        ],
        "tips": [
          {
            "warn": true,
            "text": "Inactive không xóa dữ liệu: từ lần tạo lịch sau không xếp người đó, lịch cũ vẫn còn. Không còn nút Xóa."
          }
        ]
      },
      {
        "id": "them-sua-nhan-vien",
        "title": "Điền đủ vị trí, hợp đồng, nhóm và kỹ năng 6 quầy",
        "link": "/employees",
        "images": [
          "19-employees-add",
          "19b-skill-edit"
        ],
        "steps": [
          {
            "n": "✎",
            "title": "Thêm / sửa nhân viên",
            "text": "Position: vị trí (Store Manager, Shift Supervisor, Crew…). Employment type: FT hoặc PT. Labor group: Regular, Training (nhân viên mới của cửa hàng, tính như Regular) hoặc NSO (nhân viên của cửa hàng sắp mở, PT ca 4h). Status: Active / Inactive."
          },
          {
            "n": "☆",
            "title": "Kỹ năng 6 quầy",
            "text": "Mức 3 = thành thạo, 1 = mới học, để trống = chưa đánh giá (tính như mức 1). Hệ thống ưu tiên xếp người mức 3 vào quầy quan trọng. Cập nhật trước ngày 15 hằng tháng."
          }
        ]
      },
      {
        "id": "di-ho-tro",
        "title": "Cho nhân viên đi hỗ trợ store khác: store nhận phải duyệt",
        "link": "/employees",
        "images": [
          "21-secondment-add",
          "20-secondment"
        ],
        "steps": [
          {
            "n": "⇋",
            "title": "Tạo lịch đi hỗ trợ",
            "text": "Bấm nút ⇋ trên dòng nhân viên. Chọn ngày bắt đầu, ngày kết thúc, store nhận, rồi Lưu."
          },
          {
            "n": "1",
            "title": "Tab \"Đi hỗ trợ\": theo dõi trạng thái",
            "text": "Chờ duyệt → store nhận bấm chấp nhận ở trang Phê duyệt → Active. Chỉ Active mới được tính khi xếp lịch. Giờ công tính cho store nhận."
          }
        ]
      },
      {
        "id": "hoat-dong",
        "title": "Đi training, công tác, họp: nhập để hệ thống không xếp ca giờ đó",
        "link": "/employees",
        "images": [
          "22-activity",
          "23-activity-add"
        ],
        "steps": [
          {
            "n": "3",
            "title": "Tab \"Hoạt động\"",
            "text": "Chọn store (2), bấm \"Thêm hoạt động\" (3). Danh sách hiện các hoạt động trong khoảng ngày đã chọn."
          },
          {
            "title": "Thêm hoạt động",
            "text": "Chọn nhân viên, loại (training / công tác / họp), ngày, cả ngày hay theo khung giờ. Vẫn được tính công nhưng không đứng quầy."
          }
        ]
      },
      {
        "id": "nhap-lich-ban",
        "title": "Nhập giờ nhân viên BẬN của tuần sau trước thứ Năm",
        "link": "/employee-availability",
        "images": [
          "24-availability"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Chọn \"Tuần sau\"",
            "text": "Lịch bận nhập theo từng tuần."
          },
          {
            "n": "2",
            "title": "Nhập lịch bận",
            "text": "Nhập cả tuần từ file Excel (mẫu = nút Xuất Excel)."
          },
          {
            "n": "3",
            "title": "Thêm lịch bận",
            "text": "Nhập từng dòng cho 1 người 1 ngày."
          },
          {
            "n": "4",
            "title": "Xuất Excel",
            "text": "Tải danh sách / file mẫu."
          }
        ],
        "tips": [
          {
            "warn": true,
            "text": "Nhân viên không có dòng nào = rảnh cả tuần. Ghi đủ trước khi Tạo lịch."
          }
        ]
      },
      {
        "id": "them-lich-ban",
        "title": "\"Bận từ – Bận đến\" là giờ nhân viên KHÔNG đi làm được",
        "link": "/employee-availability",
        "images": [
          "25-availability-add"
        ],
        "steps": [
          {
            "title": "Nhân viên, ngày trong tuần",
            "text": "Gõ tên hoặc mã nhân viên, chọn ngày."
          },
          {
            "title": "Bận từ – Bận đến",
            "text": "Vd đi học 07:00 – 15:00: hệ thống chỉ xếp ca sau 15:00."
          },
          {
            "title": "Bận 2 khung giờ trong 1 ngày",
            "text": "Nhập 2 dòng, vd 06:00 – 11:00 và 16:00 – 22:00: hệ thống chỉ xếp ca trong khoảng 11:00 – 16:00. Hai dòng không được trùng giờ nhau; ngày đã nghỉ phép (AL) thì không nhập thêm giờ."
          },
          {
            "title": "Nghỉ phép (AL) – bận cả ngày",
            "text": "Tick ô này: ngày đó không xếp ca."
          },
          {
            "title": "Lưu",
            "text": "Dòng mới hiện trong danh sách."
          }
        ],
        "tips": [
          {
            "text": "Trong file Excel, để trống cả Bận từ và Bận đến = rảnh ngày đó."
          },
          {
            "warn": true,
            "text": "Còn rảnh ít hơn 1 ca (PT dưới 4h, FT dưới 8h) thì ngày đó là OFF bận."
          }
        ]
      },
      {
        "id": "cau-hinh",
        "title": "Kiểm tra 1 lần: số người mở / đóng cửa và giờ đến trước khi mở",
        "link": "/store-config",
        "images": [
          "27-store-config"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Dòng cấu hình của store",
            "text": "Người mở cửa, người đóng cửa, tối thiểu mỗi giờ, trước giờ mở / sau giờ đóng (phút), ngày đóng cửa."
          },
          {
            "title": "Sai thì báo AM",
            "text": "Cấu hình ảnh hưởng mọi lần tạo lịch sau."
          }
        ]
      }
    ]
  },
  {
    "id": "tao-lich",
    "title": "3. Tạo lịch và đọc lịch",
    "intro": "Thứ Sáu: tạo lịch tuần sau, đọc các con số, kiểm tra ca từng người.",
    "sections": [
      {
        "id": "bam-tao-lich",
        "title": "Chọn store, chọn tuần sau, bấm \"Tạo lịch\"",
        "link": "/scheduling/roster",
        "images": [
          "03-roster-top"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Cửa hàng",
            "text": "Store của bạn (thường chỉ có 1)."
          },
          {
            "n": "2",
            "title": "Tuần",
            "text": "Chọn tuần sau. Mũi tên < > để lùi / tới."
          },
          {
            "n": "3",
            "title": "Tạo lịch",
            "text": "Hệ thống xếp ca trong khoảng 10 giây. Đã có lịch thì nút thành \"Tạo lại lịch\"."
          },
          {
            "n": "4",
            "title": "Download lịch làm việc",
            "text": "Tải File Excel để upload chấm công."
          },
          {
            "n": "5",
            "title": "Cập nhật lịch",
            "text": "Dùng khi lịch báo \"Lịch cũ\": chỉ xếp lại ngày bị ảnh hưởng."
          }
        ],
        "tips": [
          {
            "warn": true,
            "text": "\"Tạo lại lịch\" thay toàn bộ lịch đang lưu. Lịch đã sửa tay thì dùng \"Cập nhật lịch\", đừng tạo lại."
          }
        ]
      },
      {
        "id": "cac-o-so",
        "title": "Năm ô số cần xem đầu tiên sau khi tạo lịch",
        "link": "/scheduling/roster",
        "images": [
          "04-roster-cards"
        ],
        "steps": [
          {
            "n": "1",
            "title": "TC dự báo / thực tế",
            "text": "Dự báo cả tuần. Thực tế hiện khi các ngày đã qua."
          },
          {
            "n": "2",
            "title": "Giờ công lịch / target",
            "text": "Giờ công đã xếp so với khoảng target (số ly ÷ 10 đến ÷ 8)."
          },
          {
            "n": "3",
            "title": "CPCH lịch / target",
            "text": "Target riêng của cửa hàng theo ISB (vd 9,92). Khoảng chấp nhận 8–10, ngoài khoảng mới báo đỏ."
          },
          {
            "n": "4",
            "title": "COL %",
            "text": "Chi phí nhân sự ước tính ÷ sales dự báo."
          },
          {
            "n": "5",
            "title": "% giờ thiếu người",
            "text": "Phần giờ có ít người hơn nhu cầu. Càng gần 0 càng tốt."
          }
        ]
      },
      {
        "id": "bang-ca",
        "title": "Bảng ca: mỗi dòng một nhân viên, mỗi cột một ngày",
        "link": "/scheduling/roster",
        "images": [
          "05-roster-board"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Tổng tuần",
            "text": "CPCH và giờ công cả tuần so với target."
          },
          {
            "n": "2",
            "title": "Đầu cột ngày",
            "text": "Thời tiết, TC dự báo, CPCH, giờ công của ngày."
          },
          {
            "n": "3",
            "title": "Tên nhân viên",
            "text": "Giờ trong tuần / kỳ lương, vị trí, mức kỹ năng. Bấm để xem chi tiết."
          },
          {
            "n": "4",
            "title": "Ô ca",
            "text": "Giờ vào – ra, mã ca chấm công, Mở cửa / Đóng cửa. Màu: vàng = sáng, xanh lá = giữa, xanh dương = tối."
          },
          {
            "n": "5",
            "title": "OFF / Đủ người",
            "text": "Lý do không có ca: OFF tuần, OFF bận, đã đủ người, store đóng cửa."
          }
        ]
      },
      {
        "id": "theo-gio",
        "title": "Bảng theo giờ cho biết giờ nào thiếu hoặc dư người",
        "link": "/scheduling/roster",
        "images": [
          "06-roster-hourly"
        ],
        "steps": [
          {
            "n": "1",
            "title": "TC · Cup · Giờ công · CPCH theo giờ",
            "text": "Mỗi giờ: TC, số ly, giờ công, số người Xếp / Cần, CPCH."
          },
          {
            "title": "Đọc cột Xếp / Cần",
            "text": "Số đỏ = xếp ít hơn cần (thiếu người). Số xanh = xếp nhiều hơn cần."
          },
          {
            "n": "2",
            "title": "Xem 30 phút",
            "text": "Xem chi tiết từng 30 phút."
          }
        ],
        "tips": [
          {
            "text": "Giờ cao điểm thiếu người: kéo dài hoặc dời ca của người đang làm giờ thấp điểm sang."
          }
        ]
      },
      {
        "id": "xem-them",
        "title": "Bấm tên nhân viên hoặc \"Sự kiện & Dự báo\" để xem chi tiết",
        "link": "/scheduling/roster",
        "images": [
          "07-employee-drawer",
          "08-forecast-events"
        ],
        "steps": [
          {
            "title": "Chi tiết nhân viên",
            "text": "Ca cả tuần, hồ sơ, kỹ năng, lịch bận của người đó."
          },
          {
            "title": "Sự kiện & Dự báo",
            "text": "TC dự báo từng ngày, ngày lễ / khuyến mãi, thời tiết."
          }
        ]
      }
    ]
  },
  {
    "id": "sua-ca",
    "title": "4. Sửa ca bằng tay",
    "intro": "Chọn ô, chỉnh giờ, Xác nhận để kiểm tra, Lưu xuống hệ thống. Chỉ sửa được từ hôm nay trở đi.",
    "sections": [
      {
        "id": "chon-o-ca",
        "title": "Bấm vào ô ca cần sửa, hoặc kéo thả ca sang ô khác",
        "link": "/scheduling/roster",
        "images": [
          "10-edit-click-cell"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Bấm vào ô ca",
            "text": "Cửa sổ \"Chỉnh ca\" mở ra. Ô OFF cũng bấm được để thêm ca."
          },
          {
            "n": "2",
            "title": "Kéo thả để đổi ca",
            "text": "Kéo ca sang ô trống để chuyển ca, sang ô có ca để đổi cho nhau."
          }
        ],
        "tips": [
          {
            "warn": true,
            "text": "Ngày đã qua (hôm qua trở về trước) không sửa được."
          }
        ]
      },
      {
        "id": "chinh-gio",
        "title": "Chỉnh giờ, chọn lý do sửa, rồi bấm \"Lưu tạm\"",
        "link": "/scheduling/roster",
        "images": [
          "r1-modal-reason"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Bắt đầu – Kết thúc",
            "text": "Chọn giờ, bước 30 phút. Ca dài 1–12 giờ."
          },
          {
            "n": "2",
            "title": "Ca đang dùng trong tuần",
            "text": "Bấm để chọn nhanh một ca có sẵn."
          },
          {
            "n": "3",
            "title": "Lý do sửa (bắt buộc)",
            "text": "Chưa chọn thì \"Lưu tạm\" và \"Xóa ca\" chưa bấm được."
          },
          {
            "n": "4",
            "title": "Ghi chú",
            "text": "Không bắt buộc: ghi thêm chi tiết."
          },
          {
            "n": "5",
            "title": "Lưu tạm",
            "text": "Giữ thay đổi trên trang, CHƯA lưu vào hệ thống."
          },
          {
            "n": "6",
            "title": "Xóa ca",
            "text": "Bỏ ca, ngày đó thành OFF."
          }
        ]
      },
      {
        "id": "bang-ngay",
        "title": "Bấm vào tên thứ ở đầu cột để xem cả ngày",
        "link": "/scheduling/roster",
        "images": [
          "30-day-detail"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Chọn thứ",
            "text": "Chuyển nhanh sang ngày khác."
          },
          {
            "n": "2",
            "title": "TC · Ly dự báo",
            "text": "Cột đậm = giờ cao điểm."
          },
          {
            "n": "3",
            "title": "Thanh ca",
            "text": "Mỗi người 1 thanh, chữ là quầy đứng."
          },
          {
            "n": "4",
            "title": "Xếp / cần",
            "text": "Số người đã xếp so với cần mỗi giờ."
          },
          {
            "n": "5",
            "title": "Người không có ca",
            "text": "Chia theo lý do: OFF tuần, OFF do đã đủ người…"
          }
        ]
      },
      {
        "id": "keo-tha",
        "title": "Kéo thả ngay trên bảng ngày để sửa ca",
        "link": "/scheduling/roster",
        "images": [
          "31-day-edit"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Dời ca",
            "text": "Giữ giữa thanh, kéo sang trái / phải."
          },
          {
            "n": "2",
            "title": "Đổi giờ vào / ra",
            "text": "Kéo đầu trái hoặc đầu phải của thanh."
          },
          {
            "n": "3",
            "title": "Xóa ca",
            "text": "Rê chuột vào thanh, bấm ×: ngày đó thành OFF."
          },
          {
            "n": "4",
            "title": "Thêm người",
            "text": "Kéo tên ở nhóm OFF do đã đủ người lên biểu đồ."
          }
        ],
        "tips": [
          {
            "text": "Kéo bước 30 phút. Ca thêm mới mặc định FT 8h, PT 4h."
          }
        ]
      },
      {
        "id": "xac-nhan-bang-ngay",
        "title": "Kéo xong phải bấm \"Xác nhận\" thì mới lưu được",
        "link": "/scheduling/roster",
        "images": [
          "32-day-draft"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Ca vừa sửa",
            "text": "Viền nét đứt = sửa tạm, chưa lưu."
          },
          {
            "n": "2",
            "title": "Xác nhận",
            "text": "Kiểm tra lỗi, chọn lý do sửa cho từng ca, rồi lưu."
          },
          {
            "n": "3",
            "title": "Hủy thay đổi",
            "text": "Trả lịch về như cũ."
          }
        ],
        "tips": [
          {
            "warn": true,
            "text": "Số Xếp / cần và CPCH chỉ tính lại sau khi lưu."
          }
        ]
      },
      {
        "id": "ly-do-sua",
        "title": "Mỗi ca sửa phải chọn đúng 1 trong 7 lý do",
        "link": "/scheduling/roster",
        "images": [
          "r2"
        ],
        "steps": [
          {
            "title": "Thiếu nhân viên giờ cao điểm",
            "text": "Đông khách, cần thêm người / kéo dài ca"
          },
          {
            "title": "Dư nhân viên, cắt giờ",
            "text": "Vắng khách, rút ngắn hoặc bỏ ca"
          },
          {
            "title": "Nhân viên bận / nghỉ đột xuất",
            "text": "Ốm, việc gấp, báo sau khi đã có lịch"
          },
          {
            "title": "Nhân viên xin đổi ca",
            "text": "Nhân viên chủ động xin đổi"
          },
          {
            "title": "Kỹ năng (Proficiency)",
            "text": "Cần người đúng quầy, kèm người mới"
          },
          {
            "title": "Thiếu / thừa quản lý (MOD)",
            "text": "Giờ mở cửa thiếu hoặc trùng quản lý"
          },
          {
            "title": "Khuyến mãi, sự kiện, đơn lớn",
            "text": "Biết trước sẽ đông hơn dự báo"
          }
        ],
        "tips": [
          {
            "text": "Kéo thả đổi ca 2 người chỉ cần 1 lý do chung cho cả hai, chọn khi bấm Xác nhận."
          }
        ]
      },
      {
        "id": "xac-nhan",
        "title": "Sửa xong các ca, bấm \"Xác nhận\" để kiểm tra",
        "link": "/scheduling/roster",
        "images": [
          "12-edit-draftbar"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Thanh màu vàng",
            "text": "Cho biết số ca đã sửa tạm, chưa lưu. Ô đã sửa có dấu ✎."
          },
          {
            "n": "2",
            "title": "Xác nhận",
            "text": "Hệ thống kiểm tra lịch sau khi sửa (chưa lưu)."
          },
          {
            "n": "3",
            "title": "Xóa thay đổi chưa lưu",
            "text": "Trả lịch về như cũ."
          }
        ],
        "tips": [
          {
            "warn": true,
            "text": "Tải lại trang hoặc đóng trình duyệt khi chưa lưu = mất các ca đã sửa tạm."
          }
        ]
      },
      {
        "id": "luu-ca",
        "title": "Đọc lỗi và cảnh báo rồi mới bấm \"Lưu xuống hệ thống\"",
        "link": "/scheduling/roster",
        "images": [
          "r3-confirm-reason"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Kết quả kiểm tra",
            "text": "Lỗi (đỏ), cảnh báo (vàng) mới do lần sửa này; số trước → sau."
          },
          {
            "n": "2",
            "title": "Lý do từng ca",
            "text": "Đổi lại được ở đây. Ca kéo thả chọn lý do ở đây."
          },
          {
            "n": "3",
            "title": "Quay lại sửa",
            "text": "Sửa tiếp cho hết lỗi."
          },
          {
            "n": "4",
            "title": "Lưu xuống hệ thống",
            "text": "Có lỗi nút đổi thành \"Vẫn lưu (n lỗi)\". Chỉ dùng khi đã báo quản lý."
          }
        ],
        "tips": [
          {
            "text": "Lưu là lịch đổi ngay, kể cả khi CPCH ngoài 8–10. Lịch chuyển về \"Chờ AM duyệt\", AM duyệt lại thì mới tải được."
          }
        ]
      },
      {
        "id": "cap-nhat-lich",
        "title": "Khi lịch báo \"Lịch cũ\": bấm \"Cập nhật lịch\", xem trước rồi lưu",
        "link": "/scheduling/roster",
        "images": [
          "14-update-preview"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Xem trước thay đổi",
            "text": "Hệ thống giữ ca đã sửa tay và ngày đã qua, chỉ xếp lại ngày bị ảnh hưởng. Hiện số ca đổi, CPCH, giờ công trước → sau."
          },
          {
            "n": "2",
            "title": "Lưu cập nhật",
            "text": "Lưu các ca mới. Không có ca nào đổi thì bấm \"Xác nhận lịch đã khớp\" để tắt cảnh báo."
          }
        ]
      },
      {
        "id": "tai-lich",
        "title": "AM duyệt xong, bấm \"Download lịch làm việc\" để lấy File upload chấm công",
        "link": "/scheduling/roster",
        "images": [
          "03-roster-top"
        ],
        "steps": [
          {
            "n": "4",
            "title": "Download lịch làm việc",
            "text": "Tải file chấm công của tuần đang chọn."
          },
          {
            "title": "Upload lên hệ thống ROP",
            "text": "Như quy trình hiện tại của HR."
          },
          {
            "title": "Ngày nhân viên đi hỗ trợ",
            "text": "Ca lấy từ lịch của store nhận. Store nhận chưa có lịch thì ô để trống và file có sheet \"Cần kiểm tra\"."
          }
        ]
      }
    ]
  },
  {
    "id": "phe-duyet",
    "title": "5. Phê duyệt",
    "intro": "AM / OM duyệt lịch của mọi cửa hàng; store nhận duyệt nhân viên qua hỗ trợ.",
    "sections": [
      {
        "id": "am-duyet-lich",
        "title": "AM / OM duyệt lịch cửa hàng",
        "link": "/approvals",
        "steps": [
          {
            "n": "1",
            "title": "Mở Phê duyệt → tab \"Duyệt lịch\"",
            "text": "Có mọi lịch từ tuần này trở đi, dù cửa hàng có sửa ca hay không, đạt target hay không."
          },
          {
            "n": "2",
            "title": "Xem lịch",
            "text": "Bấm \"Xem lịch tuần…\" để mở lịch. Bảng có giờ công và CPCH so với target (đỏ = ngoài khoảng chấp nhận 8–10), COL %, giờ công FT / PT, % giờ dư / thiếu người, giờ thiếu quản lý."
          },
          {
            "n": "3",
            "title": "Duyệt",
            "text": "Bấm \"Duyệt\" từng lịch, hoặc chọn nhiều dòng rồi bấm \"Duyệt lịch đã chọn\". Cũng duyệt được ngay trên trang Lịch làm việc."
          },
          {
            "n": "4",
            "title": "Trả lại",
            "text": "Ghi lý do. Cửa hàng thấy lý do trên trang Lịch làm việc, sửa và lưu thì lịch tự quay về \"Chờ AM duyệt\"."
          }
        ],
        "tips": [
          {
            "warn": true,
            "text": "Lịch đã duyệt mà có thay đổi (sửa ca, cập nhật, tạo lại) thì phải duyệt lại."
          },
          {
            "text": "Chưa duyệt thì nút \"Download lịch làm việc\" bị khóa. AM nên duyệt sớm để cửa hàng kịp upload chấm công."
          }
        ]
      },
      {
        "id": "trang-phe-duyet",
        "title": "Nhận nhân viên store khác qua hỗ trợ",
        "link": "/approvals",
        "images": [
          "16-approvals"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Đi hỗ trợ chờ nhận",
            "text": "Store khác muốn gửi nhân viên sang. Chấp nhận hoặc từ chối (ghi lý do)."
          }
        ],
        "tips": [
          {
            "text": "Số trên menu Phê duyệt = số việc đang chờ bạn."
          },
          {
            "text": "Ảnh chụp bản cũ: nay tab đầu là \"Duyệt lịch\", tab \"Sửa lịch ngoài target CPCH\" đã bỏ."
          }
        ]
      }
    ]
  },
  {
    "id": "bao-cao",
    "title": "6. Báo cáo",
    "intro": "Theo dõi sales, giờ công, CPCH và COL %.",
    "sections": [
      {
        "id": "weekly",
        "title": "Weekly: tuần này, tuần sau và tuần sau nữa trên một trang",
        "link": "/scheduling/report",
        "images": [
          "15-report-1"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Tab Weekly",
            "text": "Cột Dự báo và Thực tế (tuần này), W+1, W+2."
          },
          {
            "n": "2",
            "title": "Cửa hàng",
            "text": "Chọn store."
          },
          {
            "title": "Đọc dòng \"Lệch so với target\"",
            "text": "\"Trong khoảng\" là tốt. \"Vượt …h\" = xếp dư giờ, cần giảm."
          },
          {
            "title": "Biểu đồ",
            "text": "Cột = số ly, đường = giờ công, vùng = khoảng target."
          }
        ]
      },
      {
        "id": "month-to-week",
        "title": "Month to Week: giờ trả lương từng nhân viên trong kỳ lương 26 → 25",
        "link": "/scheduling/report",
        "images": [
          "15-report-2"
        ],
        "steps": [
          {
            "n": "1",
            "title": "Tab Month to Week",
            "text": "Chọn kỳ lương. Mỗi dòng là một tuần, bấm để xem từng nhân viên."
          },
          {
            "title": "Bảng giờ từng nhân viên",
            "text": "Chữ đậm = chấm công, chữ thường = lịch, ~ = ước tính."
          },
          {
            "title": "Nhãn BHXH",
            "text": "PT dự kiến ≥ 90h trong kỳ: cân nhắc giảm giờ."
          }
        ]
      },
      {
        "id": "year-to-week",
        "title": "Year to Week: xem cả năm theo từng kỳ lương",
        "link": "/scheduling/report",
        "images": [
          "15-report-3"
        ],
        "steps": [
          {
            "title": "Year to Week",
            "text": "Mỗi dòng 1 kỳ lương: sales, TC, số ly, giờ công, CPCH, COL %. Bấm để xem từng tuần."
          }
        ]
      }
    ]
  },
  {
    "id": "phu-luc",
    "title": "Phụ lục: cách hệ thống xếp lịch",
    "intro": "Các quy tắc hệ thống luôn giữ khi xếp ca, và cách tính số người cần.",
    "sections": [
      {
        "id": "quy-tac",
        "title": "Quy tắc vận hành",
        "steps": [
          {
            "title": "Ca làm",
            "text": "FT, quản lý: 8h. PT: 4–8h. PT nhóm NSO: 4h/ngày, tối đa 20h/tuần. Training: như FT / PT, ưu tiên xếp vào giờ đã đủ người. Ca bắt đầu và kết thúc lúc :00 hoặc :30."
          },
          {
            "title": "Ngày nghỉ",
            "text": "FT, quản lý: 6 ngày làm + 1 OFF, tối đa 48h/tuần. Nghỉ phép không thay cho ngày OFF."
          },
          {
            "title": "Lúc nào cũng có",
            "text": "Ít nhất 2 người, trong đó 1 quản lý ca. Mở và đóng cửa theo cấu hình của store."
          },
          {
            "title": "Lịch bận",
            "text": "Không xếp vào giờ bận. Rảnh không đủ 1 ca thì OFF (PT dưới 4h, FT dưới 8h)."
          },
          {
            "title": "Đi hỗ trợ store khác",
            "text": "Giờ công tính cho store nhận, store gốc ghi \"Đi hỗ trợ\"."
          },
          {
            "title": "Store 24 giờ",
            "text": "Làm ca đêm thì hôm sau không xếp ca sáng (trước 12:00), kể cả qua tuần và khi sửa tay."
          }
        ]
      },
      {
        "id": "so-nguoi-can",
        "title": "5 bước tính số người cần",
        "steps": [
          {
            "n": "1",
            "title": "Số ly mỗi bill",
            "text": "Tổng số ly ÷ tổng số bill của 8 ngày cùng thứ, cùng giờ gần nhất, tính riêng từng kênh. Ngày lễ / double day nhân thêm hệ số."
          },
          {
            "n": "2",
            "title": "Số ly dự báo",
            "text": "TC dự báo × số ly mỗi bill, cộng 2 kênh. Vd 9,16 × 1,21 + 3,37 × 2,48 = 19,45 ly."
          },
          {
            "n": "3",
            "title": "ISB của store",
            "text": "Trung bình mức kỹ năng 6 quầy của nhân viên Regular (1–3). Vd 2,78."
          },
          {
            "n": "4",
            "title": "CPCH mỗi người làm được",
            "text": "8 ly / giờ, cộng 1 ly cho mỗi điểm ISB trên 1. Vd ISB 2,78 → 9,78."
          },
          {
            "n": "5",
            "title": "Số người cần mỗi 30 phút",
            "text": "Số ly dự báo ÷ một nửa CPCH, làm tròn, tối thiểu 2. Vd 19,45 ÷ 4,89 = 3,98 → 4 người."
          }
        ]
      },
      {
        "id": "8-buoc",
        "title": "8 bước để có một lịch hoàn chỉnh",
        "steps": [
          {
            "n": "1",
            "title": "Xếp ngày nghỉ",
            "text": "Tránh giờ bận; quản lý và FT nghỉ vào ngày vắng nhất."
          },
          {
            "n": "2",
            "title": "Xếp quản lý ca",
            "text": "Mỗi giờ có 1 quản lý."
          },
          {
            "n": "3",
            "title": "Xếp theo kỹ năng",
            "text": "FT trước, rồi PT giỏi nhất (mức 3 → 2 → 1)."
          },
          {
            "n": "4",
            "title": "Xếp FT",
            "text": "Đặt ca 8 giờ vào chỗ thiếu người nhất."
          },
          {
            "n": "5",
            "title": "Xếp PT",
            "text": "Lấp các chỗ còn thiếu, người giỏi hơn xếp trước."
          },
          {
            "n": "6",
            "title": "Tinh chỉnh ca",
            "text": "Cắt hoặc dời ca dư, giữ đủ kỹ năng."
          },
          {
            "n": "7",
            "title": "Kiểm tra lại",
            "text": "Kiểm tra từng quy tắc và kỹ năng theo từng giờ."
          },
          {
            "n": "8",
            "title": "Chấm điểm lịch",
            "text": "Đánh dấu mọi vi phạm trong lịch."
          }
        ]
      }
    ]
  },
  {
    "id": "ho-tro",
    "title": "Cần hỗ trợ",
    "intro": "Gặp vướng mắc thì báo ngay, đừng xếp tay ngoài hệ thống.",
    "sections": [
      {
        "id": "bao-loi",
        "title": "Báo cho ai",
        "steps": [
          {
            "title": "Không tạo được lịch",
            "text": "Chụp màn hình báo lỗi, gửi kèm mã store và tuần cho Digital Transformation."
          },
          {
            "title": "Ca không đúng thực tế",
            "text": "Vẫn sửa và lưu, ghi rõ lý do ở ô Ghi chú để đội dự án cải thiện."
          },
          {
            "title": "Sai nhân viên, tài khoản, cấu hình",
            "text": "Báo AM khu vực. Cấu hình cửa hàng và dự báo do OPS chỉnh."
          }
        ]
      }
    ]
  }
]
