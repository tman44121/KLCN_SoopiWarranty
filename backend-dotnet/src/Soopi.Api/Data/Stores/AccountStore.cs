using Microsoft.EntityFrameworkCore;
using Soopi.Api.Data.Entities;
using Soopi.Api.Domain.Identity;
using Soopi.Api.Domain.Shared;

namespace Soopi.Api.Data.Stores;

/// <summary>
/// Tài khoản kèm vai trò và mã hồ sơ (NV/KH) trong một truy vấn. Thực thể được theo
/// dõi; thay đổi được ghi bằng SaveChanges của TransactionRunner (hoặc <see cref="SaveAsync"/> ngoài transaction).
/// </summary>
public sealed class AccountStore(AppDbContext db)
{
    /// <summary>Đăng nhập bằng tên đăng nhập (không phân biệt hoa thường nhờ collation CI) hoặc mã nhân viên.</summary>
    public Task<Account?> FindByLoginAsync(string? login)
    {
        var username = Account.Normalize(login);
        var employeeId = login is null ? "" : login.Trim().ToUpperInvariant();
        return FirstAsync(db.Accounts.Where(a =>
            a.Username == username || db.EmployeeLinks.Any(e => e.AccountId == a.Id && e.Code == employeeId)));
    }

    /// <summary>
    /// Màn đăng nhập: tên đăng nhập / mã NV trước, rồi SĐT hoặc email của nhân viên và của khách đã có tài khoản (hồ sơ đang
    /// dùng). Xét lần lượt để tên đăng nhập luôn thắng khi trùng với SĐT/email của người khác.
    /// </summary>
    public async Task<Account?> FindForSignInAsync(string? login)
    {
        if (await FindByLoginAsync(login) is { } account) return account;
        var text = login is null ? "" : JavaText.Trim(login);
        if (text.Contains('@'))
        {
            var email = EmailAddress.Normalize(text);
            return await FirstAsync(db.Accounts.Where(a => db.EmployeeLinks.Any(e => e.AccountId == a.Id && e.Email == email)))
                ?? await FirstAsync(db.Accounts.Where(a => db.Customers.Any(c =>
                    c.AccountId == a.Id && c.Status == CustomerStatus.ACTIVE && c.Email == email)));
        }
        var phone = PhoneNumber.Normalize(text);
        if (phone.Length == 0) return null;
        return await FirstAsync(db.Accounts.Where(a => db.EmployeeLinks.Any(e => e.AccountId == a.Id && e.Phone == phone)))
            ?? await FirstAsync(db.Accounts.Where(a => db.Customers.Any(c =>
                c.AccountId == a.Id && c.Status == CustomerStatus.ACTIVE && c.Phone == phone)));
    }

    public Task<Account?> FindByIdAsync(long? id) =>
        id is null ? Task.FromResult<Account?>(null) : FirstAsync(db.Accounts.Where(a => a.Id == id));

    public async Task LockAsync(long accountId)
    {
        if (db.Database.CurrentTransaction is null) throw new InvalidOperationException("Account mutation requires a transaction.");
        // Account first, then refresh tokens: the same order as logout and password changes.
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT MaTaiKhoan FROM TaiKhoan WITH (UPDLOCK, HOLDLOCK) WHERE MaTaiKhoan = {accountId}");
        var tracked = db.Accounts.Local.FirstOrDefault(account => account.Id == accountId);
        if (tracked is not null && db.Entry(tracked).State == EntityState.Unchanged)
            await db.Entry(tracked).ReloadAsync();
    }

    public Task<Account?> FindByEmployeeIdAsync(string employeeId) =>
        FirstAsync(db.Accounts.Where(a => db.EmployeeLinks.Any(e => e.AccountId == a.Id && e.Code == employeeId)));

    public Task<Account?> FindByEmployeeIdForUpdateAsync(string employeeId)
    {
        if (db.Database.CurrentTransaction is null) throw new InvalidOperationException("Account mutation requires a transaction.");
        // Serialize role checks and account/profile writes, including when snapshot reads are enabled.
        return FirstAsync(db.Accounts.FromSqlInterpolated($"""
            SELECT a.* FROM TaiKhoan AS a WITH (UPDLOCK, HOLDLOCK)
            WHERE EXISTS (SELECT 1 FROM NhanVien AS n WHERE n.MaTaiKhoan = a.MaTaiKhoan AND n.MaNV = {employeeId})
            """));
    }

    public async Task<List<Account>> FindEmployeeAccountsAsync() =>
        await LoadAsync(db.Accounts.Where(a => a.PrincipalType == PrincipalType.EMPLOYEE));

    public Task<int> CountActiveWithRoleAsync(Role role) =>
        db.Accounts.CountAsync(a => a.Status == AccountStatus.ACTIVE && a.RoleRows.Any(r => r.Role == role));

    /// <summary>Thêm tài khoản mới và ghi ngay để có MaTaiKhoan (IDENTITY), như saveAndFlush.</summary>
    public async Task<Account> AddAsync(Account account)
    {
        db.Accounts.Add(account);
        await db.SaveChangesAsync();
        return account;
    }

    public Task SaveAsync() => db.SaveChangesAsync();

    private async Task<Account?> FirstAsync(IQueryable<Account> query) => (await LoadAsync(query.Take(1))).FirstOrDefault();

    private async Task<List<Account>> LoadAsync(IQueryable<Account> query)
    {
        var rows = await query
            .Select(a => new
            {
                Account = a,
                Roles = a.RoleRows.ToList(),
                EmployeeId = db.EmployeeLinks.Where(e => e.AccountId == a.Id).Select(e => e.Code).FirstOrDefault(),
                CustomerId = db.Customers.Where(c => c.AccountId == a.Id).Select(c => c.Id).FirstOrDefault(),
            })
            .AsSplitQuery()
            .ToListAsync();
        foreach (var row in rows)
        {
            row.Account.EmployeeId = row.EmployeeId;
            row.Account.CustomerId = row.CustomerId;
        }
        return rows.Select(row => row.Account).ToList();
    }
}

/// <summary>Hồ sơ gắn với tài khoản: nhân viên phải còn làm việc, khách phải còn hoạt động (không lưu trữ / đã gộp).</summary>
public sealed class PrincipalDirectory(Sql sql)
{
    public async Task<bool> ActiveAsync(Account account) => await ActiveNameAsync(account) is not null;

    public async Task<string> DisplayNameAsync(Account account) => (await PrincipalAsync(account))?.FullName ?? account.Username;

    /// <summary>Họ tên hồ sơ nếu hồ sơ còn hoạt động — một lần đọc cho cả hai kiểm tra lúc đăng nhập.</summary>
    public async Task<string?> ActiveNameAsync(Account account) =>
        await PrincipalAsync(account) is { Status: "ACTIVE" } principal ? principal.FullName : null;

    /// <summary>Tiền tố GiaTriSau của nhật ký CUSTOMER_ACCOUNT_LOCKED; lý do khóa đứng sau nó.</summary>
    public const string LockReasonPrefix = "Đã khóa — Lý do: ";

    /// <summary>
    /// Lý do của lần khóa tài khoản khách gần nhất, đọc từ nhật ký thao tác (tài khoản nhân viên khóa không kèm lý do).
    /// ponytail: lý do chỉ lưu trong nhật ký; thêm cột LyDoKhoa vào TaiKhoan nếu cần tra nhanh hoặc lưu lâu hơn nhật ký.
    /// </summary>
    public async Task<string?> LockReasonAsync(Account account)
    {
        if (account.PrincipalType != PrincipalType.CUSTOMER) return null;
        var after = await sql.FirstOrDefaultAsync(
            "SELECT TOP 1 n.GiaTriSau FROM NhatKyThaoTac n JOIN KhachHang k ON n.LoaiDoiTuong = 'CUSTOMER' AND n.MaDoiTuong = k.MaKH "
            + "WHERE k.MaTaiKhoan = ? AND n.HanhDong = 'CUSTOMER_ACCOUNT_LOCKED' ORDER BY n.ThoiGian DESC, n.MaNhatKy DESC",
            row => row.Str("GiaTriSau"), account.Id);
        return after is not null && after.StartsWith(LockReasonPrefix, StringComparison.Ordinal) ? after[LockReasonPrefix.Length..].Trim() : null;
    }

    private Task<(string FullName, string Status)?> PrincipalAsync(Account account) =>
        sql.FirstOrDefaultAsync<(string, string)?>(
            account.PrincipalType == PrincipalType.EMPLOYEE
                ? "SELECT HoTen, TrangThaiLamViec AS TrangThai FROM NhanVien WHERE MaTaiKhoan = ?"
                : "SELECT HoTen, TrangThai FROM KhachHang WHERE MaTaiKhoan = ?",
            row => (row.Str("HoTen")!, row.Str("TrangThai")!),
            account.Id);
}
