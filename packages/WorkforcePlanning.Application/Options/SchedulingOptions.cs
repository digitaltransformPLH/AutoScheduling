namespace WorkforcePlanning.Application.Options;

public class SchedulingOptions
{
    public const string SectionName = "Scheduling";

    public bool BackTest { get; set; }
    public string? DefaultAvailabilityWeek { get; set; }
    public string? EngineBaseUrl { get; set; }
    public string PythonExecutable { get; set; } = "python";
    /// <summary>Folder holding the engine package (the one containing <c>auto_scheduling/auto_scheduling/service.py</c>,
    /// i.e. the repo root). Required when the API is published outside the repo (IIS); empty = search up from the app folder.</summary>
    public string? EngineRoot { get; set; }
    /// <summary>TCPH band around the target, chain-wide (0.05 = +-5%); must match the engine Config.tcph_band_pct.</summary>
    public double TcphBandPct { get; set; } = 0.05;
    /// <summary>CPCH band around the store target, chain-wide (0.05 = +-5%); must match the engine Config.cpch_band_pct.</summary>
    public double CpchBandPct { get; set; } = 0.05;
}