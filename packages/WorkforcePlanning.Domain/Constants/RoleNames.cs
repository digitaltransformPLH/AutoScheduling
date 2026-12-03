namespace WorkforcePlanning.Domain.Constants;

/// <summary>Role names looked up by code (seed, store scope). "Administrator" = Admin (all permissions, all stores).</summary>
public static class RoleNames
{
    public const string Admin = "Administrator";
    public const string Om = "OM";
    public const string Am = "AM";
    public const string Sm = "SM";

    /// <summary>Old role of the seeded AM / OM accounts (before the OM / AM roles existed).</summary>
    public const string LegacyManager = "Manager";
}
