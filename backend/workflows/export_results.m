% Medical Math - matRad numerical result exporter
% Author: Devjeet Kumar Dawn
% Project ID: MM-DEVJEET-2026
% Educational and research use only.
%
% The original result fields are retained for compatibility.
% Additional fields distinguish per-fraction from total-course dose.

if ~exist('resultGUI', 'var')
    error('resultGUI not found. Run matRad_batch.m first.');
end

if ~exist('pln', 'var')
    error('Plan configuration not found. Run matRad_batch.m first.');
end

if ~isfield(resultGUI, 'physicalDose') || ...
        ~isfield(resultGUI, 'dvh') || ...
        ~isfield(resultGUI, 'qi')
    error('Required matRad result fields are missing.');
end

if ~isfield(pln, 'numOfFractions') || ...
        ~isnumeric(pln.numOfFractions) || ...
        ~isscalar(pln.numOfFractions) || ...
        pln.numOfFractions < 1
    error('A valid number of treatment fractions is required.');
end

fractionCount = double(pln.numOfFractions);

% Extract numerical results.
physicalDose = resultGUI.physicalDose;
dvh = resultGUI.dvh;
qi = resultGUI.qi;

if isfield(resultGUI, 'MU')
    MU = resultGUI.MU;
else
    MU = [];
end

if isfield(resultGUI, 'w')
    w = resultGUI.w;
else
    w = [];
end

if isfield(resultGUI, 'wSequenced')
    wSequenced = resultGUI.wSequenced;
else
    wSequenced = [];
end

scriptDir = fileparts(mfilename('fullpath'));
if exist('medicalMathConfig', 'var') && ...
        isfield(medicalMathConfig, 'outputDirectory') && ...
        ~isempty(medicalMathConfig.outputDirectory)
    outputDir = char(medicalMathConfig.outputDirectory);
else
    outputDir = fullfile(scriptDir, 'exports');
end

if ~exist(outputDir, 'dir')
    mkdir(outputDir);
end

matPath = fullfile(outputDir, 'matRad_numeric_results.mat');

save('-mat7-binary', matPath, ...
    'physicalDose', 'dvh', 'qi', ...
    'MU', 'w', 'wSequenced');

% -------------------------------------------------------
% JSON metadata
% -------------------------------------------------------

exportData = struct();

exportData.project = 'matRad Educational Research';

exportData.plan = struct();
if exist('medicalMathConfig', 'var') && ...
        isfield(medicalMathConfig, 'planName')
    exportData.plan.name = char(medicalMathConfig.planName);
else
    exportData.plan.name = 'TG-119 demonstration plan';
end
if exist('medicalMathConfig', 'var') && ...
        isfield(medicalMathConfig, 'dataset')
    exportData.plan.dataset = char(medicalMathConfig.dataset);
else
    exportData.plan.dataset = 'TG-119';
end
exportData.plan.numOfFractions = fractionCount;

if isfield(pln, 'radiationMode')
    exportData.plan.radiationMode = char(pln.radiationMode);
else
    exportData.plan.radiationMode = 'unknown';
end

if isfield(pln, 'propOpt') && isfield(pln.propOpt, 'quantityOpt')
    exportData.plan.quantity = char(pln.propOpt.quantityOpt);
else
    exportData.plan.quantity = 'physicalDose';
end

if isfield(pln, 'propOpt') && isfield(pln.propOpt, 'optimizer')
    optimizerConfig = pln.propOpt.optimizer;
    if isstruct(optimizerConfig) && isfield(optimizerConfig, 'name')
        exportData.plan.optimizer = char(optimizerConfig.name);
    elseif ischar(optimizerConfig)
        exportData.plan.optimizer = optimizerConfig;
    else
        exportData.plan.optimizer = 'unknown';
    end
else
    exportData.plan.optimizer = 'unknown';
end

exportData.dose = struct();
exportData.dose.unit = 'Gy';
exportData.dose.convention = 'per_fraction';
exportData.dose.fractionCount = fractionCount;
exportData.dose.totalCourseMultiplier = fractionCount;

exportData.provenance = struct();
exportData.provenance.dataset = exportData.plan.dataset;
if strcmp(exportData.plan.dataset, 'TG-119')
    exportData.provenance.datasetType = 'matRad demonstration dataset';
else
    exportData.provenance.datasetType = 'User-supplied CT + RTSTRUCT research dataset';
end
exportData.provenance.patientSpecific = false;
if exist('medicalMathConfig', 'var') && ...
        isfield(medicalMathConfig, 'patientSpecific')
    exportData.provenance.patientSpecific = logical(medicalMathConfig.patientSpecific);
end
exportData.provenance.clinicallyValidated = false;
exportData.provenance.disclaimer = ...
    'Educational and research results only. Not for clinical decisions.';

% Dose-valued indicators calculated on the physicalDose cube.
% -------------------------------------------------------
% Executed planning configuration metadata
% -------------------------------------------------------

exportData.plan.machine = char(pln.machine);
exportData.plan.gantryAngles = double(pln.propStf.gantryAngles);
exportData.plan.couchAngles = double(pln.propStf.couchAngles);
exportData.plan.beamletWidthMm = double(pln.propStf.bixelWidth);
exportData.plan.doseGridResolutionMm = double(pln.propDoseCalc.doseGrid.resolution.x);
exportData.plan.runSequencing = logical(pln.propSeq.runSequencing);
exportData.plan.runDAO = logical(pln.propOpt.runDAO);
exportData.plan.maxIterations = double(pln.propOpt.maxIter);
if exist('medicalMathConfig', 'var') && ...
        isfield(medicalMathConfig, 'convergenceTolerance')
    exportData.plan.convergenceTolerance = ...
        double(medicalMathConfig.convergenceTolerance);
elseif isstruct(pln.propOpt.optimizer) && ...
        isfield(pln.propOpt.optimizer, 'options') && ...
        isfield(pln.propOpt.optimizer.options, 'tol')
    exportData.plan.convergenceTolerance = ...
        double(pln.propOpt.optimizer.options.tol);
else
    exportData.plan.convergenceTolerance = NaN;
end

% Export solver status and scalar diagnostics where matRad provides them.
exportData.optimization = struct();
if isfield(resultGUI, 'info') && isstruct(resultGUI.info)
    infoNames = fieldnames(resultGUI.info);
    for infoIndex = 1:numel(infoNames)
        infoName = infoNames{infoIndex};
        infoValue = resultGUI.info.(infoName);
        if isnumeric(infoValue) && isscalar(infoValue) && isfinite(infoValue)
            exportData.optimization.(infoName) = double(infoValue);
        elseif islogical(infoValue) && isscalar(infoValue)
            exportData.optimization.(infoName) = logical(infoValue);
        elseif ischar(infoValue)
            exportData.optimization.(infoName) = infoValue;
        end
    end
end
if isfield(resultGUI, 'usedOptimizer')
    try
        [statusMessage, statusFlag] = resultGUI.usedOptimizer.getStatus();
        exportData.optimization.statusMessage = char(statusMessage);
        exportData.optimization.statusFlag = double(statusFlag);
    catch
        exportData.optimization.statusMessage = 'Optimizer status unavailable';
    end
end
exportData.optimization.maxIterations = double(pln.propOpt.maxIter);
exportData.optimization.convergenceTolerance = ...
    exportData.plan.convergenceTolerance;

if isfield(medicalMathConfig, 'objectives')
    exportData.plan.objectives = medicalMathConfig.objectives;
else
    exportData.plan.objectives = struct();
end
if isfield(medicalMathConfig, 'objectiveDefinitions')
    exportData.plan.objectiveDefinitions = medicalMathConfig.objectiveDefinitions;
else
    exportData.plan.objectiveDefinitions = [];
end
if isfield(medicalMathConfig, 'constraintDefinitions')
    exportData.plan.constraintDefinitions = medicalMathConfig.constraintDefinitions;
else
    exportData.plan.constraintDefinitions = [];
end
if isfield(medicalMathConfig, 'roleReview')
    review = medicalMathConfig.roleReview;
    if isfield(review, 'reviewedAt')
        exportData.plan.structureRolesReviewedAt = char(review.reviewedAt);
    end
    if isfield(review, 'targetCount')
        exportData.plan.reviewedTargetCount = double(review.targetCount);
    end
    if isfield(review, 'oarCount')
        exportData.plan.reviewedOarCount = double(review.oarCount);
    end
    if isfield(review, 'ignoredCount')
        exportData.plan.ignoredStructureCount = double(review.ignoredCount);
    end
    if isfield(review, 'roles')
        exportData.plan.reviewedStructureRoles = review.roles;
    end
end
exportData.plan.objectiveDoseConvention = ...
    'Objective dose parameters are per-fraction Gy.';
doseMetricNames = {
    'mean', 'std', 'max', 'min', ...
    'D_2', 'D_5', 'D_95', 'D_98'
};

exportData.structures = cell(1, numel(dvh));

for i = 1:numel(dvh)

    entry = struct();
    entry.name = char(dvh(i).name);

    entry.dvh = struct();

    doseGridPerFraction = double(dvh(i).doseGrid(:)');
    volumePoints = double(dvh(i).volumePoints(:)');

    if numel(doseGridPerFraction) ~= numel(volumePoints)
        error('DVH arrays have inconsistent lengths for structure %s.', ...
            entry.name);
    end

    entry.dvh.doseGrid = doseGridPerFraction;
    entry.dvh.doseGridPerFractionGy = doseGridPerFraction;
    entry.dvh.doseGridTotalCourseGy = ...
        doseGridPerFraction .* fractionCount;
    entry.dvh.volumePoints = volumePoints;

    % Retain all original quality indicators.
    entry.metrics = struct();

    metricNames = fieldnames(qi(i));

    for j = 1:numel(metricNames)
        fieldName = metricNames{j};

        if strcmp(fieldName, 'name')
            continue;
        end

        entry.metrics.(fieldName) = qi(i).(fieldName);
    end

    % Explicitly labelled dose metrics in Gy.
    entry.metricsPerFractionGy = struct();
    entry.metricsTotalCourseGy = struct();

    for j = 1:numel(doseMetricNames)
        fieldName = doseMetricNames{j};

        if isfield(qi(i), fieldName)
            metricValue = qi(i).(fieldName);

            if isnumeric(metricValue) && isscalar(metricValue) && ...
                    isfinite(metricValue)

                entry.metricsPerFractionGy.(fieldName) = ...
                    double(metricValue);

                entry.metricsTotalCourseGy.(fieldName) = ...
                    double(metricValue) .* fractionCount;
            end
        end
    end

    % Dimensionless indicators are kept separate from Gy metrics.
    entry.qualityIndicators = struct();

    dimensionlessNames = {'CI_1_67Gy', 'HI_1_67Gy'};

    for j = 1:numel(dimensionlessNames)
        fieldName = dimensionlessNames{j};

        if isfield(qi(i), fieldName)
            value = qi(i).(fieldName);

            if isnumeric(value) && isscalar(value) && isfinite(value)
                entry.qualityIndicators.(fieldName) = double(value);
            end
        end
    end

    if isfield(entry.qualityIndicators, 'CI_1_67Gy') || ...
            isfield(entry.qualityIndicators, 'HI_1_67Gy')

        entry.qualityIndicators.referenceDosePerFractionGy = 1.67;
        entry.qualityIndicators.referenceDoseTotalCourseGy = ...
            1.67 .* fractionCount;
    end

    exportData.structures{i} = entry;
end

jsonText = jsonencode(exportData);

jsonPath = fullfile(outputDir, 'matRad_results.json');
fid = fopen(jsonPath, 'w');

if fid < 0
    error('Could not create JSON output file.');
end

fprintf(fid, '%s', jsonText);
fclose(fid);

fprintf('\nMedical Math matRad export completed successfully.\n');
fprintf('Fractions: %g\n', fractionCount);
fprintf('Structures: %d\n', numel(dvh));
fprintf('MAT file: %s\n', matPath);
fprintf('JSON file: %s\n', jsonPath);
